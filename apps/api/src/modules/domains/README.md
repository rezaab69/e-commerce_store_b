# The domains module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): the hostnames stores are served at, their verification and TLS state, and the host-to-store map. It owns `platform.domains` ([data model §3](../../../../../docs/architecture/03-data-model.md#3-control-plane-platform-schema)).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

In P1 it gives every store its free address, `<handle>.<STORES_DOMAIN>` (DOM-001), through `PlatformDomains`, which the tenancy module calls in the transaction that creates the store. That hostname is covered by the stores domain's wildcard certificate, so it is written verified and active. Custom domains, with verification through `DomainProvider`, come in P5-WP7; host-to-store resolution for the storefront in P3.4.1.
