# The shipping module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): where a store ships and what it costs (FUL-001, FUL-003; [commerce flows §11](../../../../../docs/architecture/06-commerce-flows.md#11-shipping-rates)). It owns `tenant.shipping_zones`, `tenant.shipping_rates` and `tenant.delivery_options` ([data model §7](../../../../../docs/architecture/03-data-model.md)).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern                | Where                                                   | Rule                                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Zones                  | `domain/shipping.ts`, `application/shipping.ts`         | Countries, each whole or by region. A country is in one zone of the store at most: writers take a lock of the store first                                                            |
| Rates                  | `domain/shipping.ts`                                    | Flat, by the value of the goods after discounts, or by weight. A range holds its minimum and not its maximum                                                                         |
| Quotes                 | `application/quotes.ts`                                 | `ShippingQuotes.quote(lines, merchandiseAmount, destination)`: `not_required`, `unavailable` (`no_zone` or `no_rate`), or the rates, cheapest first. The checkout (P4-WP7) calls it  |
| Pickup and delivery    | `domain/delivery.ts`, `application/delivery-options.ts` | Offered beside the rates, by the address's country, region, city and the beginning of its postal code, and from a smallest order on. Text is compared without case, spaces and signs |
| Other sources of rates | `application/ports.ts`                                  | `ShippingRateProvider`; `ZoneRates` is the adapter over the store's tables                                                                                                           |

Tests: `domain/` holds the rules; `application/` runs the use cases on the in-memory adapters of `test-support/testbed.ts`; `src/shipping-tax.int.test.ts` runs the API against PostgreSQL, with the matrix of addresses and carts of P4-WP4.
