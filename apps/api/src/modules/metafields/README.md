# The metafields module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): the fields a merchant adds to products, variants, collections, customers and orders, and what each record holds in them (CAT-010). The admin calls them custom data. It serves `/admin/v1/stores/{storeId}/metafield-definitions` and the `metafields` of each kind of record ([API design §10.2](../../../../../docs/architecture/04-api-design.md#102-admin-api--adminv1)), and owns `tenant.metafield_definitions` and `tenant.metafield_values` ([data model §9](../../../../../docs/architecture/03-data-model.md#9-operations)).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern         | Where                                | Rule                                                                                                                                                                                                          |
| --------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Types and rules | `domain/metafields.ts`               | A value is checked against its field on every write: its type, then the field's bounds or list of choices. A field keeps its kind of record, key and type for life; at most 50 fields for each kind of record |
| Values          | `application/metafields.ts`          | Written several at once, all or none, by key; `null` clears one. Rich text is sanitized as a description is, and an image is a ready one of the library, which then counts as used                            |
| Who may         | `interface/metafields.controller.ts` | The fields belong to the store's settings; a value to its record: whoever may change products changes theirs                                                                                                  |
| Shoppers        | `Metafields.shown`                   | Only of products, variants and collections, and only fields marked as visible. A check in the database refuses a visible field of customers or orders                                                         |
| Events          | `infrastructure/metafield-events.ts` | `metafields.changed` and `metafield_definition.changed`, for the storefront's cache                                                                                                                           |

Tests: `domain/metafields.test.ts` holds the validation of every type (P6-WP8 Verify); `application/metafields.test.ts` runs the use cases in memory; `src/catalog-enrichment.int.test.ts` runs the API against PostgreSQL.
