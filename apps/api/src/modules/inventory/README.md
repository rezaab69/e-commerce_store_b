# The inventory module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): each store's stock by variant and location, and the ledger of every change to it (INV-001 to INV-003; [commerce flows §6](../../../../../docs/architecture/06-commerce-flows.md#6-inventory)). It serves `/admin/v1/stores/{storeId}/locations` and `/inventory/levels`, `/inventory/adjustments` and `/inventory/movements` ([API design §10.2](../../../../../docs/architecture/04-api-design.md)), records `inventory.level_changed` (API design §11.2), and owns `tenant.locations`, `inventory_levels`, `inventory_movements` and `inventory_reservations` ([data model §4](../../../../../docs/architecture/03-data-model.md)). Reservations, sales and fulfillments join with checkout and orders (P4).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern | Where | Rule |
| --- | --- | --- |
| Stock rules | `domain/stock.ts` | `available = on_hand − committed − reserved`. A change is a delta or a count; for a "stop selling" (`deny`) variant a decrease may not take `available` below zero, a "continue selling" one may go negative. `on_hand` stays within ±1,000,000,000. A variant is for sale when it is untracked, continues selling, or has stock available |
| Default location | `inventory.module.ts`, `application/inventory.ts` | Registered as the `default-location` step of tenancy's `ProvisioningSteps`, so every new store gets it while it is provisioned; created on first use too, should a store lack it |
| Levels of variants | `inventory.module.ts`, `application/inventory.ts` | Registered with the catalog's `VariantListenerRegistry`: every save of a product gives each new variant a level of zero at the default location, in the save's transaction. Tracking and policy stay the catalog's, read through `CatalogVariants` |
| Stock of collections | `inventory.module.ts` (`InventoryWorkerModule`), `application/inventory.ts` (`AvailableStock`) | In the worker, inventory provides the catalog's `CollectionStockRegistry` with each variant's available stock summed over locations, so that automated collections can match on `stock` (P2-WP4) |
| Availability for search | `application/availability.ts` (`InventoryAvailability`), exported by `InventoryWorkerModule` | Whether each live variant can be bought, from its tracking and policy (the catalog's) and its available stock summed over locations, by the same rule as a location's (`sellable` in `domain/stock.ts`); read by the search index (P2-WP5) |
| Adjustments | `application/inventory.ts`, `infrastructure/postgres-inventory-repository.ts` | Up to 100 changes at one location, all or none: the variants' settings are locked (`FOR SHARE`), then their levels (`FOR UPDATE`, in variant order); every change is decided before any is written. Each level that changes gets its movement (`adjustment`, with the reason and the actor) and its `inventory.level_changed` in the same transaction; a count that matches writes nothing |
| Ledger | `packages/db/migrations/0009_inventory.sql` | Append-only: the runtime role cannot update, delete or truncate `inventory_movements`. The ledger sums to the level (NFR-DATA-03) |
| Lists | `infrastructure/postgres-inventory-repository.ts`, `interface/inventory.controller.ts` | Locations by creation; levels by variant within a location, each named by its product and variant through `CatalogVariants.labels` (P2-WP6; a page may show fewer than its limit when variants left their product: the cursor names the last level read); movements newest first |
| Stock for the catalog | `inventory.module.ts`, `stockedVariants` in `infrastructure/postgres-inventory-repository.ts` | Provided to the catalog's `StockedVariantsRegistry`: the store's variants with stock available summed over locations, as a subquery for the product list's stock filter (P2-WP6) |

Tests: `domain/stock.test.ts` holds the rules, with fast-check properties (the ledger sums to on hand; "stop selling" never goes below zero; a refusal changes nothing). `application/inventory.test.ts` runs the use cases on the in-memory adapters of `test-support/testbed.ts`. `inventory.int.test.ts` runs the API against PostgreSQL: the default location, levels of new products, adjustments with their ledger and events, 100 concurrent decrements against 10 units, a property test of random concurrent changes, opposite lock orders, and the ledger's permissions.
