# The webhooks module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): telling the programs of a store's merchant what happens there (API-005; [API design §11.3](../../../../../docs/architecture/04-api-design.md#113-outbound-webhook-delivery-p8)). It serves `/admin/v1/stores/{storeId}/webhooks` and owns `tenant.webhooks` and `tenant.webhook_deliveries` ([data model §9](../../../../../docs/architecture/03-data-model.md#9-operations)).

| Folder            | Holds                                                             | Must not               |
| ----------------- | ----------------------------------------------------------------- | ---------------------- |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL |
| `infrastructure/` | Repositories, the sender, the jobs                                | Contain business rules |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern              | Where                                    | Rule                                                                                                                                                                                                                        |
| -------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Managing webhooks    | `application/webhooks.ts`                | Only people manage them. Nobody has events sent, or reads a payload, whose data they may not read. The secret is answered once and kept sealed, since it signs                                                               |
| An event happens     | `interface/webhook-topics.subscriber.ts` | One delivery for each webhook that wants the topic, in the transaction in which the event is handled                                                                                                                        |
| Sending              | `application/sending.ts`, `application/signature.ts`               | One run for each webhook, held by a lease on its row: take what is due, send it outside any transaction, write what came of it, ask for the next run                                                                         |
| An address that fails | `application/retries.ts`, `application/sending.ts` | 13 attempts in 48 hours, then `failed`. Nothing but failures for seven days switches the webhook off and records `webhook.disabled`; the `tenancy` module writes to the owners                                          |
| Private addresses    | `runtime/security/outbound-fetcher.ts`   | The form of an address is checked when it is saved, and where it leads at every delivery                                                                                                                                     |
| A queue that is down | `ResumeDeliveries`                       | What is due is in the table; every ten minutes a job for each store asks again for what is late                                                                                                                             |
| Installed apps | `application/app-webhooks.ts`, `interface/app-webhooks.subscriber.ts` | A row for each installation, which merchants do not see. Address, topics and secrets are asked of the `apps` module each time. `app.uninstalled` is the last delivery; three days later the row goes |

Adding a topic: add its event to `WEBHOOK_TOPICS` in `packages/contracts`, with the permission its data needs, and its name to `admin.webhooks.topicNames` in every language.

Tests: `application/*.test.ts` run the rules in memory; `webhooks.int.test.ts` sends through the real worker to the receiver that the developers' guide prints.
