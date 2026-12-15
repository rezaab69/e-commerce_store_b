# The content module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map).

| Folder | Holds | Must not |
| --- | --- | --- |
| `domain/` | Entities, value objects, domain services, events, invariants | Import frameworks, the ORM, or anything doing I/O |
| `application/` | One use case per command or query; the ports the module needs | Know about HTTP or SQL |
| `infrastructure/` | Repositories and provider adapters | Contain business rules |
| `interface/` | Controllers bound to contracts, job processors, event subscribers | Contain business rules |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.
