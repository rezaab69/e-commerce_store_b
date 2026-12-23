# The discounts module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): a store's discount codes, whether one applies to a cart, and who has used it (DSC-001, DSC-002; [commerce flows §9](../../../../../docs/architecture/06-commerce-flows.md#9-discounts)). It serves `/admin/v1/stores/{storeId}/discounts` and owns `tenant.discounts`, `tenant.discount_targets` and `tenant.discount_redemptions` ([data model §7](../../../../../docs/architecture/03-data-model.md)).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern                | Where                      | Rule                                                                                                                                                                                                                                                                                                                  |
| ---------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Whether a code applies | `domain/discount.ts`       | Status, dates, limits, eligible lines, then minimums; the first that fails is the `reason`. Minimums count the whole cart before discounts, whatever the discount targets                                                                                                                                             |
| Managing codes         | `application/discounts.ts` | Unique per store in any case. A target must exist when it is added; one deleted later stays listed without a title and matches nothing. A discount that was used cannot be deleted, only turned off                                                                                                                   |
| In a cart              | `application/pricing.ts`   | `CartDiscounts.check` for a code being entered, `CartDiscounts.evaluate` on every recalculation. It answers what `@sb/pricing` takes; no amount is computed here                                                                                                                                                      |
| Claiming and releasing | `application/redeeming.ts` | `DiscountRedemptions.claim` locks the discount's row, checks everything again, then raises `used_count` with a conditional `UPDATE` and writes the redemption, in the caller's transaction. Checkout claims last, so that the lock is short. `release` undoes both. The checkout (P4-WP6, P4-WP7) is the first caller |
| Per-customer limits    | `application/redeeming.ts` | Uses by the cart's customer or by its email address. A cart's own claim never counts against it                                                                                                                                                                                                                       |

Tests: `domain/` holds the rules; `application/` runs the use cases on the in-memory adapters of `test-support/testbed.ts`; `discounts.int.test.ts` runs the API and concurrent claims against PostgreSQL (P4-WP5 Verify).
