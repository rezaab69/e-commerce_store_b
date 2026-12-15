# The storefront module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): the Storefront API's reading routes and the publishable keys of headless storefronts ([ADR-020](../../../../../docs/adr/0020-storefront-api-module.md)). It serves `/storefront/v1` ([API design §10.3](../../../../../docs/architecture/04-api-design.md#103-storefront-api--storefrontv1)) and `/admin/v1/stores/{storeId}/publishable-keys`, and owns `platform.publishable_keys` ([data model §3](../../../../../docs/architecture/03-data-model.md)). Menus came with P3-WP6 and search with P3-WP7; pages come with P5, carts and checkout with their own modules (P4).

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
| Admission | `application/admission.ts`, `interface/storefront-access.ts` | Exactly one credential: a service token, which names a host or a store, or a publishable key. The endpoint interceptor asks before it reads the request's input, and the rate limiter asks which client it is. Unknown host or store: `404`. Wrong, expired or doubled credential: `401`. A key used from an origin it does not allow, or a store out of service: `403` (its profile is still answered, with the status) |
| Publishable keys | `application/publishable-keys.ts`, `infrastructure/key-cache.ts` | Created and deleted, never changed; at most 20 per store, counted under a lock. Each process keeps a key for a minute, and a deletion is announced to every process once it has committed. Unknown keys are never kept |
| Visibility | `StorefrontCatalog` (catalog), `ShownThemes` (themes) | Decided by the module that owns the data: active products, published collections, the published theme. A draft theme needs a preview token of that store |
| Products | `application/storefront-reads.ts` | One unit of work for the catalog, the images and the stock of a page. The price of a card is the lowest of all its variants, as in sorting, filters and the index |
| Filters | `application/storefront-reads.ts`, `ProductFiltering` (search) | The engine is asked between two units of work, never inside one, and answers identifiers; the products are read from the catalog again. The merchant's own order is known to the database alone, so the matching identifiers (at most 5,000) are ordered there. Without the engine, filters answer `503` and an unfiltered page has `facets: null` |
| Search | `application/storefront-reads.ts`, `ProductFiltering` (search) | `/search` and `/search/suggest` (P3-WP7). The engine is asked outside any unit of work for one more identifier than the page holds; the cards are read in its order, so a product hidden since it was indexed is left out. Offset cursors bound to the words, sort and filters; pages stop at 1,000 results. Suggestions add published collections whose titles hold every word, from the database. Without the engine, `503` |
| Menus | `application/storefront-menus.ts`, `ShownMenus` (content) | A menu by handle or identifier (P3-WP6). Fixed links become `/`, `/search` and `/collections`; product and collection links become their handle's path when shoppers can see them, read in one request per kind. An item that resolves to nothing is left out with its children, and so are page and blog links until P5. The answer is tagged with the menu and every product and collection it links to |
| Cursors | `interface/storefront-queries.ts` | Bound to their sort and filters. A cursor without filters carries the order it was read in, and is refused when the merchant has changed it since. Everything in a cursor is checked: it comes from the client |
| Caching | `interface/storefront.controller.ts`, `runtime/http/cacheable.ts` | Every answer has an `ETag` and the tags of what it shows. What its tags cover is `no-cache` (ask again, usually `304`); lists that a new product would join, and filtered views, are fresh for 30 seconds; drafts are `no-store` |

Tests: `domain/`, `application/` and `interface/` hold the unit tests (each credential and refusal, cursors that were tampered with, what happens while the engine is down). `storefront.int.test.ts` runs the API against PostgreSQL, Valkey and Meilisearch: what never shows, by any route; an index that is behind; drafts; filters and facets, options included; search with typos, filters, sorts, pages and suggestions; `304`; hostile input. `src/storefront-performance.int.test.ts` times every read on the large store (NFR-PERF-03), and instant search against 100 ms at the 95th percentile (NFR-PERF-07).
