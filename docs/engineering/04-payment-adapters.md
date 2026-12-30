# Adding a Payment Provider

> v1.0 · 2026-12-25 (P6-WP9)

Every gateway is an adapter behind one port, `PaymentProvider`, and every adapter passes the same conformance suite ([ADR-008](../adr/0001-foundational-decisions.md), PAY-008). The rest of the platform asks an adapter for its capabilities and never for its name. This guide is the way from "we want gateway X" to a payment method in Settings → Payments. The two real adapters are the examples: `zarinpal-provider.ts` and `zibal-provider.ts`, in `apps/api/src/modules/payments/infrastructure/`.

## 1. Before any code

Read the provider's own reference, and try its test system by hand. Write an ADR that answers these questions; a "no" to one in bold means that the provider cannot be offered.

| Question | Why it matters |
| --- | --- |
| **Is card data entered only on the provider's page or in its fields?** | Card data never reaches the platform |
| **Can the state of a payment be asked for?** | What a browser or an unsigned notification says is never believed |
| **Is taking the money a call of ours**, or can it be made one? | An order is never missing for money that was taken |
| **Does money that we do not take go back?** By a call, or by itself, and after how long? | The order may turn out to be impossible after the shopper paid |
| **Does taking it twice take it once?** | Answers get lost, and the platform asks again |
| Does it know the amount we expect, or must we compare? | A payment of another amount is never captured |
| How are refunds made: in parts, how often, for how long, and with which idempotency key? | Without a key, find out how a lost answer is told from a refund that was not made |
| Does its API tell of disputes, and say how risky it finds a payment? | The order shows both (PAY-010); without them the merchant records disputes by hand |
| Which currencies, limits and units does it take? | Amounts are integers in minor units; convert with `wholeUnitsOf`, never by hand |
| How does the test system differ? Does it separate merchants? | The suite skips only what the test system cannot show, and says so |
| What must be registered: domains, addresses, `Referer`? | It belongs in the method's description in the admin |

## 2. The adapter

Implement `PaymentProvider` (`apps/api/src/modules/payments/application/provider.ts`). It holds no state, reads no table and is given the account with each call.

1. **Declare capabilities honestly.** What an adapter cannot do is refused, not half done. The platform adapts: without `cancels` nothing is given up at the provider, with `refunds: 'none'` staff record refunds by hand, without `notifications` the worker asks, without `disputes` staff record them.
2. **Map the states.** Money that the shopper paid and we have not taken is `authorized`; taken is `captured`. A code you do not know is never `captured`.
3. **Use `postJson`** (`provider-http.ts`) for a JSON API: it has the time limit, allows no redirect, bounds the answer and leaves the request out of errors.
4. **Tell `unavailable` from `refused`.** `unavailable` means no answer, or none that can be trusted: asking again is safe, and too many of them take the method off the checkout for a while. `refused` means that the provider said no. An answer about one account or payment alone ("too many attempts", "in progress") is `unavailable` with `isThrottled`, so that one merchant cannot switch the provider off for all.
5. **Check with zod whatever you read**, above all what becomes part of an address the shopper is sent to.
6. **Read no card number or hash**, masked or not. Put no credential into an error, a reference or a log.
7. **`risk` and `disputes`** repeat what the provider said, mapped to the platform's words: an unknown reason is `other`, and an unknown state is `under_review`. Never guess a risk: `null` is the answer when the provider says nothing.
8. **`accepts` tells a live account from a test one** where the provider's credentials do. Test money must never make a real order.

## 3. Registration

| Where | What |
| --- | --- |
| `packages/contracts/src/payments.ts` | The name in `PAYMENT_GATEWAYS` (stored with every payment, so it never changes), its currencies, the schema of its credentials, and its branch of `createPaymentProvider` |
| `infrastructure/payment-adapters.ts` | The adapter in `paymentProviders` |
| `apps/admin/src/payments/payment-method-form.ts` and the message catalog under `admin.settings.payments` | Its fields and words |
| `test-support/<name>-stub.ts` | Its API as you saw it answer, with the date |

The database keeps credentials sealed as one document, so a new provider needs no migration.

## 4. The conformance suite

`describeProviderConformance` (`test-support/provider-conformance.ts`) runs the same scenarios for every adapter: creating, approving, declining, capturing once, a wrong amount, giving up, refunds in whole and in part, what is held, disputes, unknown and other merchants' payments, currencies, nobody at the other end, credentials in answers, and signatures. Call it twice.

| Run | File | Command |
| --- | --- | --- |
| Against the stand-in, on every pull request | `<name>-provider.test.ts` | `pnpm test` |
| Against the provider's own test system, before the adapter ships or changes | `<name>-provider.sandbox.test.ts` | `pnpm test:providers` |

The setup gives the suite the adapter, two merchants, two amounts, a reference that names nothing, the adapter with nobody at the other end, and `pay`, which does what the shopper does. Options switch off only what a test system cannot show: `separatesMerchants`, `listsHeld` and `hasSecret`; each skipped scenario is reported as skipped. Never switch one off to make an adapter pass.

Beside the suite, test what is particular to the provider: the exact request, its codes, its limits, and what happens when money goes back before it is taken.

## 5. Before it is offered

- [ ] The ADR is accepted, with what the provider cannot do and what that means for merchants.
- [ ] The suite passes against the stand-in and against the real test system; the output is in the pull request.
- [ ] A shopper pays with it end to end (`e2e/tests/checkout.spec.ts`, through `pnpm --filter @sb/api test-bank`).
- [ ] The security review's questions ([security §8](../architecture/07-security-and-compliance.md)) are answered for it.
- [ ] One real payment and its refund were made with a merchant's live account before the first merchant is told of it.
