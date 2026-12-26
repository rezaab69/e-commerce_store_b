# The analytics module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern    | Where                                                                   | Rule                                                                                                                                                                                                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Visits     | `application/recording.ts`, `infrastructure/valkey-visit-sessions.ts`   | A page view begins a visit, which lasts until half an hour without one, or until a campaign's link brings the visitor back. Whatever else the storefront tells counts only within a visit, so whoever may not be measured leaves nothing. Crawlers are not counted. Without Valkey, events are dropped and the shopper notices nothing |
| Pseudonyms | `infrastructure/valkey-visit-sessions.ts`                               | An HMAC of store, address and browser under a salt of the day, which is gone after two days. Neither address nor browser is stored                                                                                                                                                                                                     |
| Sources    | `domain/visits.ts`                                                      | The campaign's own words, else the ad network of the click, else the site before. The cart keeps the last source that is known, and the order takes it along (MKT-001)                                                                                                                                                                 |
| Counting   | `application/counting.ts`, `infrastructure/postgres-analytics-store.ts` | Each hour the last three days of a store are counted again from the events. A later step of the funnel counts the steps before it as taken                                                                                                                                                                                             |
| Sales      | `application/overview.ts`, `application/reports.ts`                     | Read from the orders each time (`ORDER_REPORTS` of the orders module), never copied, so they equal the ledger                                                                                                                                                                                                                          |
| Consent    | `application/consent.ts`                                                | Kept for two years; a refusal ends the visit under way                                                                                                                                                                                                                                                                                 |

`analytics.int.test.ts` compares the figures with the orders themselves for periods of a day to a year, and measures the dashboard on 20,000 orders.
