# The identity module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): merchant and staff accounts, their passwords, sessions and the single-use tokens sent by email. It serves the Auth API (`/auth/v1`, [API design §10.1](../../../../../docs/architecture/04-api-design.md#101-auth-api--authv1)) and owns the tables `platform.users`, `platform.sessions` and `platform.auth_tokens` ([data model §3](../../../../../docs/architecture/03-data-model.md#3-control-plane-platform-schema)).

| Folder | Holds | Must not |
| --- | --- | --- |
| `domain/` | Entities, value objects, domain services, events, invariants | Import frameworks, the ORM, or anything doing I/O |
| `application/` | One use case per command or query; the ports the module needs | Know about HTTP or SQL |
| `infrastructure/` | Repositories and provider adapters | Contain business rules |
| `interface/` | Controllers bound to contracts, job processors, event subscribers | Contain business rules |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern | Where | Rule ([security §5.1](../../../../../docs/architecture/07-security-and-compliance.md#51-merchants-and-staff)) |
| --- | --- | --- |
| Passwords | `domain/credentials.ts`, `infrastructure/argon2-password-hasher.ts` | At least 10 characters, no composition rules, refused when breached; Argon2id (19 MiB, 3 passes) from `node:crypto`, stored as a PHC string and rehashed at sign-in when the parameters rise |
| Sessions | `domain/sessions.ts`, `interface/session-cookie.ts` | 256-bit token in the `__Host-sb_session` cookie, only its SHA-256 stored; 7 days idle, 30 days absolute; replaced at every sign-in; all ended by a password reset |
| Emailed links | `application/account-emails.ts` | Created by the worker, so no secret passes through the queue; 24 hours for verification, 60 minutes for a reset; single use; a new link retires the older ones; the token travels in the URL fragment |
| Abuse | `domain/abuse.ts`, `infrastructure/valkey-attempt-limiter.ts` | 5 attempts a minute per IP and per account; a delay from the second failure (0.5 s, doubling to 8 s); a bot challenge after three; counted in Valkey, in the process while Valkey is unreachable |
| Enumeration | `application/` | Sign-up, resend and forgot-password answer the same whether the address has an account; sign-in gives one answer for every failure and checks an unknown email against a decoy hash |

The HTTP process uses `IdentityModule` (the Auth API, the email producer); the worker uses `IdentityWorkerModule` (the `email.account` job, which sends through the runtime's `EmailProvider`). The breached-password check is an offline list of common passwords and the bot challenge accepts everything: both wait for a hosted provider (P0-WP8).

Tests: `application/*.test.ts` run the use cases against the in-memory adapters of `test-support/`; `interface/auth.controller.test.ts` drives the HTTP layer; `identity.int.test.ts` runs the flows against PostgreSQL, Valkey and the worker.
