# The reviews module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): what buyers wrote about products, what of it shoppers see, and what it adds up to (CAT-011; [commerce flows §13.1](../../../../../docs/architecture/06-commerce-flows.md#131-reviews-cat-011-p6-wp8)). It serves `/admin/v1/stores/{storeId}/reviews`, a product's reviews and `/orders/{token}/reviews` in the Storefront API, and owns `tenant.reviews`, `tenant.product_ratings` and `tenant.review_requests` ([data model §9](../../../../../docs/architecture/03-data-model.md#9-operations)).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern              | Where                                           | Rule                                                                                                                                                                                                |
| -------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What can be reviewed | `domain/review.ts` (`reviewableLines`)          | A product of an order that reached its shopper, or was paid for when nothing is sent; none of a test, cancelled or refunded order. One review for each product and order; writing again replaces it |
| What waits           | `domain/review.ts` (`suspicionsOf`, `statusOf`) | Everything, or only text with a link, in capitals or repeating itself, as the store chose. What staff turned down waits again when it is rewritten                                                  |
| The rating           | `infrastructure/postgres-reviews.ts`            | `product_ratings` is written in the unit of work that changes what is shown, so it never disagrees with the reviews                                                                                 |
| Asking for one       | `interface/review-requests.processor.ts`        | Daily: orders sent as many days ago as the store chose, each once (`review_requests`). The notifications module decides whom to write to                                                            |
| Limits               | `interface/reviews.controller.ts`               | Per shopper's address and per store, as every form of a shopper (security §5.2)                                                                                                                     |

Tests: `domain/review.test.ts` holds the rules against spam (P6-WP8 Verify); `application/reviews.test.ts` runs the use cases in memory; `src/catalog-enrichment.int.test.ts` runs purchase, review, moderation, limits and the email against PostgreSQL.
