# ADR-024 — Zibal is the second payment gateway, in the mode that returns money nobody took

- **Status:** Accepted
- **Date:** 2026-12-25
- **Deciders:** repository owner

## Context

The first launch market is Iran (decision D1, settled 2026-12-25 for the start: stores elsewhere keep working). PAY-008 asks for a second provider, so that a merchant is not tied to one gateway and the `PaymentProvider` port is proven by more than one adapter. The owner chose Zibal.

What follows was read in Zibal's own API reference (<https://help.zibal.ir/IPG/API/>) and seen on its public test account, both on 2026-12-25:

- The shopper pays on the bank's page and comes back, as with Zarinpal. The money is taken by `verify`; amounts are whole rials, from 1,000 to 4,000,000,000.
- There are two ways to ask for a payment. Of the usual one, the reference does not say what becomes of money that nobody verifies. Of the "lazy" one it does: it goes back to the shopper's card after 20 minutes.
- `verify` does not take the amount, so it cannot refuse a wrong one.
- No call gives a payment up, and the payment API lists none that wait to be verified.
- Refunds are another service (`/v1/account/refund`), with a token of its own and a corporate banking account that Zibal has to open first. The test account has neither, and the reference names no idempotency key.
- The test account has one merchant ID, `zibal`, which everybody shares, at the same address as live payments.
- The payment page lets nobody in who does not come from the site registered for the gateway: it reads the `Referer` header.

## Decision

Zibal joins Zarinpal behind the port, as `zibal`.

- **The lazy mode, always.** The platform decides after the shopper has paid whether an order can be made. When it cannot, the money must go back without anybody's help.
- **The port says what a provider cannot do.** `cancels: false`: giving up means that nobody here will take the money, and the provider returns it. A provider that would keep it cannot be offered. `listsHeld: false`: reconciliation from the provider's side has nothing to read, and nothing to find, since such money has gone back. `refunds: 'none'`: the merchant returns money in Zibal's panel and records it, as for a manual payment.
- **The amount is checked before the capture**, against the inquiry's.
- **The shared test account works in test mode only, and no other account does there** (`accepts` on the port). A test payment can never become a real order, and a real card is never charged for a test one.
- **The page that sends the shopper to a gateway names the store's origin**, and nothing else of the address.

## Alternatives considered

- **The usual mode.** Nobody promises what happens to unverified money. That is not good enough for a payment whose order could not be made.
- **Refunds through the API now.** They move money, and there is no account to test them with. An adapter that was never seen to work is not offered.
- **Another gateway.** Zibal has a public test account and a published reference, so the conformance suite can run against the real service.

## Consequences

- A merchant can offer both gateways; the shopper chooses. When one does not answer, the checkout goes on offering the other.
- Refunds of Zibal payments are always recorded by hand. The refund dialog says why.
- The store's address must be registered with Zibal, and changing the primary domain means registering the new one.
- Neither gateway holds payments for days or offers wallets, so manual capture (PAY-009) and CHK-009 still wait for a provider that does.

**Revisit when** a merchant with Zibal's banking service can lend an account for testing refunds: the port takes `refunds: 'partial'`, and `description` can carry the refund's key, by which an answer that was lost is found again.
