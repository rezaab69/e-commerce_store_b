# The checkout module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): from a cart to its order ([commerce flows §4, §6 and §12](../../../../../docs/architecture/06-commerce-flows.md#4-checkout-and-order-creation)). It serves the cart's payment methods, payment sessions and completion, and the draft orders of `/admin/v1/stores/{storeId}/draft-orders`. It owns `tenant.draft_orders`, and calls `cart`, `inventory`, `discounts`, `payments`, `customers` and `orders`.

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern             | Where                         | Rule                                                                                                                                                                             |
| ------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What can be ordered | `application/draft.ts`        | Says everything that is missing at once, and refuses a total the shopper has not seen                                                                                            |
| Starting            | `application/checkout.ts`     | One unit of work locks the cart with the order it becomes, holds stock and claims the discount; then the provider is asked. A payment that cannot start opens the cart again     |
| Completing          | `application/completing.ts`   | `settle` may be called by anyone, any number of times, at the same time. It asks the provider outside a unit of work, and writes the order in one                                |
| Draft orders        | `application/draft-orders.ts` | A draft is a prepared cart of the `cart` module with a number and a state; its link opens this checkout, and completing one places the order through the same `CompleteCheckout` |
| Triggers            | `interface/`                  | The shopper's return, a payment's outcome event, the end of its time, and an hourly sweep, which also asks the providers what they still hold                                    |

Tests: `application/` on `test-support/testbed.ts`; `src/checkout.int.test.ts` races returns, checks and shoppers for the last unit against PostgreSQL; `e2e/tests/checkout.spec.ts` is journey J4.
