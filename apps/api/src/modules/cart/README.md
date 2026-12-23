# The cart module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): shoppers' carts, from the first line to checkout (CRT-001, CRT-003, CRT-005; [commerce flows §3](../../../../../docs/architecture/06-commerce-flows.md#3-cart)). It serves `/storefront/v1/carts` ([API design §10.3](../../../../../docs/architecture/04-api-design.md)) and owns `tenant.carts` and `tenant.cart_lines` ([data model §6](../../../../../docs/architecture/03-data-model.md)). Checkout, payments and merging a guest's cart on sign-in join later in P4.

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern            | Where                                                           | Rule                                                                                                                                                                                                                                                                               |
| ------------------ | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who may use a cart | `application/carts.ts`, `infrastructure/cart-tokens.ts`         | Whoever has its token: 32 random bytes, answered once, of which the cart keeps the SHA-256 hash. No token, a wrong one, an expired cart and another store's cart are all the same 404                                                                                              |
| Lines              | `domain/cart.ts`                                                | At most 100 lines of 9,999 units. The same variant with the same properties is one line. A quantity grows only to what is available of a variant that stops selling, over all the cart's lines; a smaller one is always accepted                                                   |
| Concurrent changes | `infrastructure/postgres-cart-repository.ts`                    | Each change locks the cart's row and moves its `version` on, so changes apply one after the other                                                                                                                                                                                  |
| Recalculation      | `application/carts.ts`, `application/pricing.ts`                | Every answer is computed from live prices and stock by `@sb/pricing`. A line no longer sold is left out of the totals and shown at its last price. Whether prices include tax comes from the `tax` module; tax itself, and shipping, wait for the destination at checkout (P4-WP7) |
| Discount codes     | `application/carts.ts`, `application/pricing.ts`                | One per cart; the `discounts` module says whether it applies, when it is entered and in every answer. One that stops applying stays, takes nothing off and says why (P4-WP5)                                                                                                       |
| Notices            | `domain/cart.ts` (`noticesOf`)                                  | A line keeps the price, availability and titles the shopper last saw; a difference is told once. A read writes only when something changed or the expiry is over a day old                                                                                                         |
| Expiry             | `application/cleanup.ts`, `interface/cart-cleanup.processor.ts` | 30 days after the last visit (`CART_LIFETIME_DAYS`). A nightly job per store deletes expired carts in batches: 90 days for one with an email, never a locked or completed one                                                                                                      |
| Limits             | `apps/api/src/runtime/http`                                     | 10 changes a second per cart; `Idempotency-Key` on added lines, scoped to the cart's token                                                                                                                                                                                         |

Prices come from the catalog (`StorefrontCatalog.cartVariants`), stock from inventory (`InventoryAvailability.stockOf`), images from media.

Tests: `domain/cart.test.ts` holds the rules; `application/carts.test.ts` runs the use cases on the in-memory adapters of `test-support/testbed.ts`; `cart.int.test.ts` runs the API against PostgreSQL, with concurrent changes, isolation between stores, retries, the rate limit and the cleanup.
