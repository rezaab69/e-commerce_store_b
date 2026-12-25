# The domains module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): the hostnames stores are served at, their verification and TLS state, and the host-to-store map. It owns `platform.domains` ([data model §3](../../../../../docs/architecture/03-data-model.md#3-control-plane-platform-schema)).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern                   | Where                                                           | Rule                                                                                                                                                                                             |
| ------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The free address          | `application/platform-domains.ts`                               | `<handle>.<STORES_DOMAIN>`, written verified and active in the transaction that creates the store (DOM-001). It always stays                                                                     |
| What may be connected     | `domain/hostname.ts`                                            | A name of two labels or more, taken from whatever address was pasted, in its ASCII form. The platform's names, private endings and `DOMAINS_BLOCKED` are refused                                 |
| What becomes of a domain  | `domain/connection.ts`                                          | A pure function of its state and what DNS and the edge said: how often it is looked at, when it is given up, released or no longer primary. A DNS server that does not answer proves nothing     |
| Adding, primary, removing | `application/custom-domains.ts`                                 | At most 20 per store, behind the entitlement `domains.custom`. The free address takes over when the primary one goes. Announces `domain.verified`, `domain.removed` and `domain.primary_changed` |
| The look at DNS           | `application/domain-checks.ts`, `infrastructure/domain-jobs.ts` | Every minute the worker claims up to 50 domains that are due, asks DNS and the edge with no transaction open, and records the outcome in the store's unit of work                                |
| The edge                  | `application/domain-provider.ts`                                | The port. `infrastructure/edge-domains.ts` is the platform's own edge; `infrastructure/local-domains.ts` the stand-in for `.localhost`                                                           |
| One store per hostname    | migrations `0036`, `0037`                                       | A unique index over verified rows: of two stores that ask, one proves it                                                                                                                         |
| Closing a store           | `interface/closed-store.subscriber.ts`                          | Its domains are released (DOM-004)                                                                                                                                                               |

Tests: `domain/*.test.ts` and `application/custom-domains.test.ts` hold the rules, `infrastructure/edge-domains.test.ts` the DNS answers, and `domains.int.test.ts` runs the API and the worker against PostgreSQL. How a certificate is made is in [infrastructure §5](../../../../../docs/architecture/08-infrastructure-and-operations.md#5-domains-dns-and-tls).
