# The billing module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): plans, entitlements, usage and subscriptions. It owns `platform.plans`, `subscriptions` and `entitlement_overrides` ([data model §3](../../../../../docs/architecture/03-data-model.md#3-control-plane-platform-schema)).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern                | Where                                             | Rule                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vocabulary             | `@sb/contracts` (`entitlements.ts`)               | The keys of [product vision §9](../../../../../docs/product/01-product-vision-and-scope.md#9-business-model), each a limit (`null` is unlimited), a feature, a number or an enumeration. A plan's `entitlements` hold every key                                                                                                                     |
| Plans                  | `application/plan-catalog.ts`                     | Versioned data. `PlanCatalog.publish` adds a version and makes those before it `legacy`; stores keep theirs, trials start on the newest that is not `legacy`. The runtime role can change nothing of a version but its `visibility` (migration `0050`). Prices are placeholders in rials until the owner sets them. Staff use `pnpm platform plans` |
| Usage                  | `application/usage.ts` (`UsageMeters`)            | One meter per limit: what is counted belongs to other modules, which register a counter when the application starts. `GET /usage` answers how near each is; over a limit nothing is deleted, only adding more is refused                                                                                                                            |
| Trials                 | `domain/trial.ts`, `application/subscriptions.ts` | Every store starts trialing on the latest `growth` plan for 14 days, in the transaction that creates it (`BillingSubscriptions.startTrial`, called by tenancy). Stores created before `0006` were given their trial by the migration                                                                                                                |
| Effective entitlements | `application/store-entitlements.ts`               | The plan's values, each replaced by an unexpired override of the store whose value fits its key; others are ignored. Not in `domain/`, because the vocabulary is a contract                                                                                                                                                                         |
| Checks                 | `EntitlementsService`                             | `has`, `limit` and `assertWithinLimit` (`plan_limit_exceeded`, 403, with `entitlement` and `limit` in `meta`), at the point of use. `organizationStoreLimit` is the highest `stores.max` among an organization's open stores, or the trial plan's without any                                                                                       |
| Cache                  | `EntitlementsService`                             | Per store, 60 s in each process ([system architecture §9](../../../../../docs/architecture/01-system-architecture.md#9-caching)). A writer of plans, subscriptions or overrides calls `invalidate(storeId?)`, which reaches every process over Valkey (`runtime/cache`). An override that expires applies up to 60 s longer                         |

The subscription's status does not change the entitlements yet: trials end, plans are chosen and payments fail from P7.

Tests: `application/*.test.ts` against an in-memory repository; `src/entitlements-and-flags.int.test.ts` runs the seeded plans, trials, the store limit and overrides against PostgreSQL; `src/plan-changes.int.test.ts` moves a store between a large and a small plan and tries every limit in both.
