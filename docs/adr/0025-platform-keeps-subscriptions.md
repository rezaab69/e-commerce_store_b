# ADR-025 — The platform keeps its own subscriptions, and each period is an invoice paid at the bank

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** repository owner

## Context

Merchants pay for the platform by the month or the year (BIL-002, BIL-003). The architecture assumed a hosted subscription service, which would hold the merchant's card, charge it, send notifications and be the record of who has paid (system architecture §13 named Stripe Billing).

The first launch market is Iran (decision D1). No such service works there, and the platform must not depend on a hosted one (decision of 2026-11-22). The gateways that do work, Zarinpal (ADR-021) and Zibal (ADR-024), take one payment at a time: the payer goes to their bank's page and comes back. They keep no card for later charges, have no plans or subscriptions, and send no notifications.

## Decision

**The platform is the record.** The `billing` module keeps subscriptions, invoices, payments and credit in its own tables. A provider only takes one payment for one invoice.

**Every period is an invoice.** The invoice of a renewal is made seven days before the period ends and is due when it ends. The merchant opens it and pays on the bank's page. Nothing is charged by itself, and there is no card to keep. What another platform calls a failed payment is here an invoice that was not paid in time; reminders and the grace period (P7-WP3) start from that.

**The port is small.** `BillingProvider` creates a payment, says how it stands and takes it. The adapter is the payments module's Zarinpal adapter with the platform's own merchant ID, which is a setting of the server. `billing` is a lower module than `payments`, so `payments` hands the adapter over when the application starts.

**A payment counts when the provider says so.** The browser's return proves nothing. The API asks the provider when the merchant returns, and the worker asks about every payment that is still open, so a browser that never comes back loses nothing. Applying a paid invoice is one transaction, and doing it twice changes nothing.

**Changes of plan:**

| Change | When | Money |
| --- | --- | --- |
| Trial to a plan | When the first invoice is paid. The period starts then, or when the trial ends if that is later | The whole period |
| To a dearer plan, same interval | When the invoice is paid | The difference for the rest of the period |
| To a cheaper plan, or from a year to a month | At the end of the period | The next invoice is of the new plan |
| From a month to a year | When the invoice is paid; a new period starts | A year, less what is left of the month |
| Cancel | At the end of the period; can be taken back until then | Nothing more is invoiced |

**Amounts** are computed by `packages/pricing`, in whole rials because the gateway takes no less, and rounded in the merchant's favour. Credit, which staff may give, is used before a payment is asked for; an invoice that credit covers is paid at once.

**Tax** is one rate for the platform's own country, a setting, applied to merchants there. An invoice keeps the seller, the buyer and the rate as they were when it was made.

## Alternatives considered

- **A hosted subscription service.** None serves the market, and it would be a dependency the owner has ruled out.
- **Direct debit through Zarinpal** (the merchant signs a mandate at their bank). It would allow automatic charges, but needs a contract the platform does not have, and few banks take part. The port can carry it later.
- **Paying through the stores' payment sessions.** They belong to a store and its shoppers, under row-level security, and end in an order. The adapter is shared; the records are not.

## Consequences

- Merchants pay by hand each period. Reminders matter more than they would elsewhere, and a year for the price of ten months is worth offering first.
- The catalog needs no synchronizing to a provider, and there are no provider notifications to handle: the parts of P7.2.1 and P7.2.5 that ask for them are answered by the platform's own tables and the worker's reconciliation.
- Refunds of subscriptions are given as credit, or by hand in the gateway's panel.

**Revisit when** direct debit is available to the platform, or a market with a hosted service that the owner accepts is opened.
