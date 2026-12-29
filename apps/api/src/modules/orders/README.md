# The orders module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): placed orders, as they were sold ([data model §6](../../../../../docs/architecture/03-data-model.md)). It serves `/admin/v1/stores/{storeId}/orders`, `/storefront/v1/orders/{orderToken}` and `/storefront/v1/customers/me/orders`, and owns `tenant.orders`, its lines, `tenant.order_events`, `tenant.fulfillments` and `tenant.refunds` with their lines, and `tenant.invoices`.

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern                 | Where                                               | Rule                                                                                                                                                                                      |
| ----------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Placing                 | `application/placing.ts`                            | In the caller's unit of work, which holds the cart's row. The amounts are those of the totals engine, copied; the number comes from the store's counter, so it has no gaps and no repeats |
| One order per cart      | `orders_store_id_cart_id_key`                       | The database's own guarantee behind the checkout's                                                                                                                                        |
| The status page's token | `infrastructure/order-tokens.ts`                    | Made from the order's identifier under a key of `PREVIEW_TOKEN_KEYS`; the order keeps its hash                                                                                            |
| What staff may do       | `domain/status.ts`                                  | The only place that allows a change of status; `actions` of the API comes from it                                                                                                         |
| Changing an order       | `application/managing.ts`                           | Locks the order, then writes its new version, its timeline entry and its event together, with the stock and the payment                                                                   |
| Sending                 | `application/fulfilling.ts`, `domain/after-sale.ts` | Never more than is left to send. The units leave the stock in the same unit of work                                                                                                       |
| Refunding               | `application/refunding.ts`                          | The amounts come from `calculateRefund` of the pricing package. One refund waits for its provider at a time, and the order's row is locked, so no two can exceed what was received        |
| Held payments           | `application/holding.ts`                            | Asked of the provider by the worker after `payment_action` was recorded; reminders once, and what the provider gave back followed, every hour                                             |
| Invoices                | `application/documents.ts`                          | The number is given once, from the order or from the store's counter. The document is data for the `PdfRenderer` port                                                                     |
| Export                  | `application/order-transfer.ts`                     | Pages of orders for the bulk job, by the list's own filters                                                                                                                               |
| The provider's part     | `interface/refund-requests.ts`                      | An event of the outbox, then a job: the provider is asked in no unit of work, with the refund's identifier as the key, until it answers                                                   |
| Reading an order        | `infrastructure/postgres-order-repository.ts`       | Read again when its version moved while its parts were read, so an answer never mixes two moments                                                                                         |
| Customers' totals       | `interface/customer-totals.subscriber.ts`           | Counted again from the orders on each event, never added to                                                                                                                               |
| Emails                  | `interface/order-notices.ts`                        | `OrderNotices` tells the notifications module what an order's shopper may read of it, and which shipment or refund is which                                                               |
| Disputes | `application/disputing.ts`, `interface/dispute-news.ts` | Staff record what the bank wrote, of what was paid; what a provider reports comes as `payment.disputed` and is the provider's to change. No money moves. Risk and disputes are read from the payments module with the order |

Tests: `application/` and `interface/` on the adapters of `test-support/testbed.ts`; `orders.int.test.ts` works with orders, `src/checkout.int.test.ts` places them, and `src/after-sale.int.test.ts` sends and refunds them, against PostgreSQL.
