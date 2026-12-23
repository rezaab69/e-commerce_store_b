# The tax module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): the taxes a store charges by destination (TAX-001, TAX-002; [commerce flows §10](../../../../../docs/architecture/06-commerce-flows.md#10-taxes)). It owns `tenant.tax_rates` ([data model §7](../../../../../docs/architecture/03-data-model.md)). Whether prices include tax and whether shipping is taxed are store settings, which tenancy owns.

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern                | Where                                             | Rule                                                                                                                                                                                                              |
| ---------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rates                  | `domain/tax-rates.ts`, `application/tax-rates.ts` | A fraction as decimal text, never a float. By country, or by a region of it; the name is unique in its place                                                                                                      |
| How a sale is taxed    | `application/taxes.ts`                            | `StoreTaxes.forSale`: at the shipping address, else the billing address, else where the store is. Country and region rates are all charged. `beforeDestination` is what the cart uses: the settings, and no rates |
| Amounts                | `@sb/pricing`                                     | This module answers rates and settings; it computes nothing                                                                                                                                                       |
| Other sources of rates | `application/ports.ts`                            | `TaxProvider`; `TableTaxRates` is the adapter over the store's table                                                                                                                                              |

Tests: `domain/` holds the rules; `application/` runs the use cases on the in-memory adapters of `test-support/testbed.ts`; `src/shipping-tax.int.test.ts` runs the API against PostgreSQL, with the matrix of addresses and carts of P4-WP4.
