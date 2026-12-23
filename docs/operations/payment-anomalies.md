# Runbook: payment anomalies

What to do when an alert of `infra/alerts/commerce.yaml` fires. Every section is one alert. How the platform is meant to behave is in [Commerce flows](../architecture/06-commerce-flows.md) §4–§5 and §12.

**First, for all of them.** The platform repairs itself where it can: every trigger may settle a payment again, and none makes a second order or moves money twice. So no step here can do harm by being repeated, and nothing is ever corrected with SQL on `payment_sessions`, `transactions` or `orders`.

```
pnpm platform payments stuck
```

lists the payments that were taken without an order for more than five minutes, and the refunds without an answer for more than an hour. The commands need the environment of the API and `SYSTEM_DATABASE_URL` ([Platform CLI](platform-cli.md)).

## A payment without an order

`PaymentWithoutOrder` · pages · `sb_payments_without_order{mode="live"}`. A shopper paid and has no order. Every five minutes the worker tries to settle each of them again, so one that stays has a cause that repeats.

1. `pnpm platform payments stuck` for the store, the payment and its provider.
2. `pnpm events dead-letters` for failed jobs `payments.settle`, and the worker's logs for the payment's identifier (`ps_…`): the reason is there.
3. By cause:
   - *The worker or a queue is down*: start it. The next round, at most five minutes later, settles the payments.
   - *The provider does not answer*: see [below](#a-provider-does-not-answer). Settling resumes when it does.
   - *An error of ours*: fix and release it. The payments settle after the release. Do not give the money back while a fix is close: the shopper wants the order.
4. If no order can be made, give the money back in the provider's dashboard, then record it:

   ```
   pnpm platform payments mark-returned <store> <payment> --reason "Paid back in the dashboard, reference 123"
   ```

   The platform does not verify it with the provider. The command is audited with the operator and the reason, and refuses a payment that has an order or went back already.
5. Tell the merchant, who can tell the shopper.

## Payments are not counted

`PaymentsNotCounted` · pages. No worker reports the number, so nobody would hear of a payment without an order. Look at whether a worker runs, whether it has `SYSTEM_DATABASE_URL`, and whether its metrics reach the collector. `pnpm platform payments stuck` gives the answer meanwhile.

## A refund without an answer

`RefundStuck` · ticket. A refund was asked for more than an hour ago, and the provider neither made nor refused it. The worker asks again every hour, with the same key, so a refund that was made is not made twice.

1. `pnpm platform payments stuck` names the store, the order and the refund.
2. Look for the payment in the provider's dashboard. If the provider refuses there too, its reason is what the merchant needs: they can refund by hand from the order once the pending refund failed.
3. If the provider's API is what fails, wait for it.

## A payment was given back

`PaymentReturned` · ticket. The platform took money, could not make an order of it, and gave it back. It did what it should; the shopper still left without an order. The worker or the API logs `A payment arrived for a cart that no longer waits for it` at the time. The usual cause is a cart that was changed or completed another way after the payment had started. More than a few in a day is a defect: open one.

## An order was oversold

`OrderOversold` · ticket. A payment arrived after its reservation of stock had ended, and somebody else had bought the last unit. The order stands and carries the warning in its timeline. The merchant decides: restock, or cancel with a refund. If it happens often, compare the length of reservations with how long the provider's page stays open.

## A provider does not answer

`PaymentProviderAway` · pages. More than half of the calls to one provider time out or fail. Checkout hides its methods for 30 seconds at a time and offers the store's others.

1. Is it them or us? Look at the provider's status page, and at the other providers: if all fail, it is our way out (DNS, egress, TLS).
2. If it is them, nothing needs switching off. Payments that were under way are asked about again until they are settled.
3. After it, check that `pnpm platform payments stuck` is empty.

## Many payments fail

`PaymentFailuresHigh` · ticket. The provider answers, and the answer is no. One store: its credentials or its account at the provider; the merchant sees the reason in Settings → Payments. All stores: a change at the provider, or in our adapter since the last release: `pnpm test:providers` shows whether the sandbox still agrees with it.

## Fewer checkouts succeed

`CheckoutSuccessDropped` · pages. Of the payments shoppers start, the share they finish is less than half of what it was at this hour a week ago.

1. Is a provider failing or away? Then its own alert says more.
2. Was something released? Roll it back first, look afterwards.
3. Go through a checkout yourself in a store in test mode, on a phone.

## Orders are slow to appear

`OrderCreationSlow` · ticket. From the shopper's return to the order takes more than three seconds at the 95th percentile ([NFR-PERF-09](../product/03-non-functional-requirements.md)). Traces of `POST /carts/{id}/complete` show which part: the provider's answer, which is theirs, or the database. In the database, look first for a single store with a very busy variant: its orders wait for each other.
