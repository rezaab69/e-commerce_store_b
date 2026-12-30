# The payments module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): how a store is paid, each attempt to pay, and the ledger of what moved at a provider (PAY-001 to PAY-007; [commerce flows §5](../../../../../docs/architecture/06-commerce-flows.md#5-payments)). It serves `/admin/v1/stores/{storeId}/payments/providers` and `/webhooks/payments/…`, and owns `tenant.payment_provider_configs`, `tenant.payment_sessions`, `tenant.transactions` and `tenant.payment_notifications` ([data model §6](../../../../../docs/architecture/03-data-model.md)).

| Folder            | Holds                                                             | Must not                                          |
| ----------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| `domain/`         | Entities, value objects, domain services, events, invariants      | Import frameworks, the ORM, or anything doing I/O |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL                            |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules                            |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules                            |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern                     | Where                                                      | Rule                                                                                                                                                                                              |
| --------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A store's methods           | `application/methods.ts`                                   | One per provider and mode, one enabled per provider. Credentials are sealed before they are stored and opened only for a provider call                                                            |
| An attempt to pay           | `application/sessions.ts`                                  | One idempotency key makes one session. Every call to a provider runs between two units of work, under a lease on the session's row; the answer, the ledger row and the event are written together |
| States                      | `domain/session.ts`                                        | Only forwards. What a browser or a notification says is a reason to ask the provider, never an answer                                                                                             |
| Providers that send nothing | `interface/payment.processors.ts`                          | `payments.check` asks until the payment ends; a nightly round asks about what is overdue                                                                                                          |
| Notifications               | `application/notifications.ts`                             | Stored as sent, verified, deduplicated by event, then processed by a job                                                                                                                          |
| Refunds                     | `application/sessions.ts`, `application/order-payments.ts` | `OrderPayments.standing` says what was received and what the provider can give back. A refund repeated with its key moves money once, also after an answer that was lost                          |
| Risk and disputes | `application/sessions.ts` (`refreshDisputes`), `domain/dispute.ts` | What a provider says of a payment is kept with it and decides nothing. A provider with `capabilities.disputes` is asked after each notification; `payment.disputed` tells what changed |
| Money nobody expects        | `application/reconciling.ts`                               | Hourly, the provider is asked what it still holds; a payment that had ended here goes back (`returnLate`). A call that is only throttled says nothing of the provider's health                    |

## Adding a provider

[Adding a payment provider](../../../../../docs/engineering/04-payment-adapters.md) is the guide: the questions to answer first, the port, where to register the adapter, and the conformance suite.

Tests: `application/` runs the use cases on the in-memory adapters of `test-support/testbed.ts`; `payments.int.test.ts` runs the API and concurrent work against PostgreSQL and proves that credentials appear in no log, answer or table (P4-WP6 Verify).
