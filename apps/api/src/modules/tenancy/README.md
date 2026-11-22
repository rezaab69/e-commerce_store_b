# The tenancy module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): organizations and their members, roles, the store registry, provisioning and the store lifecycle. It owns `platform.organizations`, `organization_members`, `roles`, `stores` and `store_members`, and each store's `tenant.store_settings` and `tenant.store_counters` ([data model §3, §7](../../../../../docs/architecture/03-data-model.md#3-control-plane-platform-schema)). It serves the organization and store routes of the Admin API ([API design §10.2](../../../../../docs/architecture/04-api-design.md#102-admin-api--adminv1)).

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
| Organization at sign-up | `interface/account-organization.hook.ts` | Registered with identity's `AccountCreationHooks`, so the organization and its owner membership are written in the sign-up transaction (P1.2.2) |
| Handles | `domain/handle.ts` | 3–40 lowercase letters, digits and single hyphens, starting with a letter; reserved names refused; unique without case ([system architecture §7.7](../../../../../docs/architecture/01-system-architecture.md#77-store-registry-and-lifecycle)) |
| Store profile | `domain/store-profile.ts` | A real country, ISO 4217 currency, IANA time zone and BCP 47 language |
| Creation | `application/stores.ts` | One transaction registers the store in `trial` and its free address (through the domains module); provisioning follows |
| Provisioning | `infrastructure/provisioning-steps.ts` | Idempotent steps in the store's tenant transaction (settings, counters); `store.created` once, when the last step has run |
| Lifecycle | `domain/lifecycle.ts` | Only the listed transitions; `store.status_changed` on each |
| Access to organizations | `application/organizations.ts` | Members of an organization see it; owners and admins change it and create its stores; strangers get 404 |
| Access to a store | `interface/store-access.ts` | The tenant interceptor's `StoreAccess` (system architecture §7.3): members of the store's organization and members of the store (`store_members`) enter it; strangers get 404. Owners and admins of the organization change it until permissions arrive (P1-WP4) |
| Store defaults | `infrastructure/provisioning-steps.ts` | Written through `StoreDefaults`, a `TenantRepository`, in a unit of work of the store |

Tests: `domain/*.test.ts`; `application/tenancy.test.ts` runs the use cases against the in-memory adapters of `test-support/`; `interface/tenancy.controller.test.ts` drives the HTTP layer; `tenancy.int.test.ts` runs creation, collisions, provisioning and every transition against PostgreSQL.
