# ADR-021 — Zarinpal, a redirect gateway, is the reference payment provider

- **Status:** Accepted
- **Date:** 2026-12-22
- **Deciders:** repository owner

## Context

[ADR-008](0001-foundational-decisions.md) puts payments behind a `PaymentProvider` port, with a reference card adapter whose fields the provider hosts. The plan assumed Stripe. Decision D2 ([product vision §11](../product/01-product-vision-and-scope.md)) had to be settled before P4-WP6: merchants sell in Iran, where Stripe is not available and card payments run on the banks' own pages, reached through a gateway.

Zarinpal differs from what the plan assumed. The shopper leaves the store, pays on the bank's page and comes back. There are no hosted fields and no wallets. It sends no notifications. A paid payment is not taken until the merchant verifies it. A reversal is possible only for the whole amount and within 30 minutes.

## Decision

Zarinpal is the reference provider, beside cash on delivery and bank transfer. The rest of ADR-008 stands: the port, merchant-owned accounts, no card data on the platform, and one conformance suite.

- **The port describes both flows.** An adapter declares `flow: 'redirect'` or `'hosted_fields'`, wallets, manual capture, refunds and their window, and notifications. The platform asks for capabilities, never for a provider's name.
- **"Paid" at Zarinpal is `authorized`; its verification is the `capture`.** The money is taken only once the platform has recorded the payment, so an order is never missing for money that was taken without anyone noticing.
- **The platform asks.** What the browser brings back is unsigned and is only a hint to look. The state always comes from the provider's API, on the shopper's return and from a job until the payment ends.
- **Notifications are built and tested all the same**, against the fake provider, for the gateways that send them.

## Alternatives considered

- **Stripe, as planned.** Not available to the merchants this is built for.
- **Waiting for a provider with hosted fields.** Merchants could not sell until one is found, and a redirect keeps card data further away than fields on our page would.
- **Treating "paid" as captured and verifying at once.** One state fewer, but a crash between the two leaves money that nobody asked for and nothing in the ledger.

## Consequences

- PAY-002 is met by the bank's page and its second factor rather than by hosted fields; CHK-009 (wallets) has no provider and moves to the first one that offers them.
- A store whose currency is not the rial has manual methods only until a second provider (P6-WP9, PAY-008).
- The payment step of the checkout (P4-WP7) sends the shopper away and must survive their not coming back.
- Refunds (P4-WP9) can go through this adapter only within 30 minutes of the payment and in full. Later or partial ones are recorded, and the merchant returns the money themselves.
- A merchant must register the store's domain with Zarinpal, and the platform's outgoing address for reversals.

**Revisit when** a provider with hosted fields or notifications is added: it needs an adapter that passes the suite, not a new decision.
