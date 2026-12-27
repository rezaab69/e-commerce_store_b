# Notifications

The emails a store sends to shoppers and staff (P4-WP10; NTF-001). Commerce flows §13; data model §7; API design §10.2; ADR-022. What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map).

Other modules import only `index.ts`. The folders follow engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern                 | Where                                                                               | Rule                                                                                                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which emails there are  | `domain/notification.ts`                                                            | One list with the audience of each; a test keeps it equal to the contract's and the database's                                                                                    |
| From an event to emails | `application/announcing.ts`, `interface/order-emails.subscriber.ts`                 | One row of the log per recipient, in the event's unit of work, under a key of the event and the recipient. The key never holds an address                                         |
| Sending                 | `application/delivering.ts`                                                         | Take the row, write the email, send it outside any unit of work, record the answer. A row that was sent is never taken again                                                      |
| Refused or away         | `runtime/email/email.ts`                                                            | `EmailRefusedError` is final. Anything else releases the row and fails the job, which BullMQ repeats                                                                              |
| The words and the look  | `application/rendering.ts`                                                          | Pure. ICU texts under `email.*`, the runtime's layout, the store's name, logo and color. Values are data: the layout escapes them                                                 |
| Sign-in codes           | `deliverCode` in `application/delivering.ts`                                        | The code is made after the row is taken and is in the email alone                                                                                                                 |
| Returned email          | `domain/mail-report.ts`, `infrastructure/imap-mailbox.ts`                           | The `Message-ID` of every email names its store and row. Reports are untrusted: they are looked up and nothing more                                                               |
| Whose address           | `domain/sender-domain.ts`, `application/sender-domains.ts`                          | One address per store, proven by the DNS record of a DKIM key made for it. The key is opened outside the unit of work, for the one email it signs. Only emails to shoppers use it |
| Preview and test        | `domain/sample.ts`, `application/managing.ts`                                       | A made-up order. A test goes to the caller's own address                                                                                                                          |
| Retention               | `interface/email-jobs.processor.ts`                                                 | 90 days, deleted nightly for each store                                                                                                                                           |
| Reviews and stock       | `application/inviting-reviews.ts`, `application/announcing.ts` (`AnnounceLowStock`) | A shopper is asked for a review only with consent to marketing, checked again as the email is sent; staff who opted in hear once what runs out (P6-WP8)                           |

**To add an email:** a type in `packages/contracts` and `packages/db` (with a migration for the check), its audience and sample, its texts, a case in `rendering.ts`, and who asks for it.

Tests: the use cases run on `test-support/testbed.ts`; `rendering.test.ts` keeps snapshots of every email in both text directions; `notifications.int.test.ts` runs the events through the worker on PostgreSQL and Valkey, and reads reports from a Dovecot mailbox.
