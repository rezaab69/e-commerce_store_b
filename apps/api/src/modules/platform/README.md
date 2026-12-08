# The platform module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): feature flags (PLT-005) and platform staff; impersonation and console operations arrive with P7. It owns `platform.feature_flags` and `platform_staff` ([data model §3](../../../../../docs/architecture/03-data-model.md#3-control-plane-platform-schema)).

| Folder | Holds | Must not |
| --- | --- | --- |
| `domain/` | Entities, value objects, domain services, events, invariants | Import frameworks, the ORM, or anything doing I/O |
| `application/` | One use case per command or query; the ports the module needs | Know about HTTP or SQL |
| `infrastructure/` | Repositories and provider adapters | Contain business rules |
| `interface/` | Controllers bound to contracts, job processors, event subscribers | Contain business rules |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern | Where | Rule |
| --- | --- | --- |
| Rules | `domain/flag-rules.ts` | A disabled flag is off for everyone (a kill switch). An enabled flag without rules is on for everyone; otherwise it is on where any audience matches: listed stores, a share of stores (a stable bucket of 0–9999 from the flag's key and the store), or platform staff |
| Port | `application/feature-flags.ts` | `FeatureFlags` (`isEnabled`, `evaluateAll`), provided under `FEATURE_FLAGS`. An unknown flag is off |
| Adapter | `infrastructure/open-feature-flags.ts`, `database-flag-provider.ts` | Evaluates through the OpenFeature API with a provider over `platform.feature_flags`; each application registers it under a domain of its own, because the API is process-wide. Flags are switches: any type but boolean is a mismatch, and answers the default |
| Cache | `application/flag-definitions.ts` | Every flag, 60 s in each process, dropped on `platform.flags`; whether a user is platform staff, 60 s per user, dropped on `platform.staff` (which the platform CLI publishes, P1-WP9). Rules that do not fit their schema turn the flag off |
| Changes | `application/flag-admin.ts`, `interface/flags-command.ts` | `pnpm flags list · set · remove`. A new flag starts off and needs a description. Each change is audited in `platform.audit_logs` (`feature_flag.created`, `.changed`, `.removed`, with the operator's name), then announced to every process over Valkey. The script imports these files directly, since the module's `index.ts` loads NestJS decorators that Node.js cannot strip |

Tests: `domain/flag-rules.test.ts`, `application/flag-admin.test.ts` and `interface/flags-command.test.ts` against an in-memory repository; `src/entitlements-and-flags.int.test.ts` runs `pnpm flags` as a process of its own while the API serves, which follows each change without a restart.
