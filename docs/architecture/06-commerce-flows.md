# Commerce Flows

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Data model](03-data-model.md) · [API design](04-api-design.md) · [Testing strategy](../engineering/02-testing-strategy.md) · [ADR-008, ADR-011, ADR-014](../adr/0001-foundational-decisions.md)

This document specifies the behavior of everything that touches money, stock or orders. These rules are the ones that must never be wrong; each is backed by mandatory tests (§13).

## 1. Principles

1. **The server decides.** Prices, discounts, shipping, taxes and totals are computed on the server from stored data. Nothing price-related is accepted from a client.
2. **One totals engine.** A single pure function computes totals for the cart, the checkout and the order. There is no second implementation anywhere.
3. **Integers only.** Money is integer minor units with a currency. No floating point.
4. **Idempotent by construction.** Any operation that a client, a provider or a job may repeat produces the same result the second time.
5. **A paid shopper always gets an order.** When money has been taken for an unchanged cart, the order is created even if something else (stock, a discount limit) changed meanwhile; the anomaly is flagged for the merchant.
6. **Explicit state machines.** Every status has a defined set of transitions; anything else is rejected.
7. **Facts are immutable.** Orders, transactions, inventory movements and timeline events are snapshots or append-only records.

## 2. Totals calculation

### 2.1 Pipeline

The engine takes: lines (unit price, quantity, taxable flag), applicable discounts, the selected shipping rate, the tax configuration for the destination, and the currency. It returns every intermediate amount, so the cart display, the checkout summary and the order snapshot are literally the same numbers.

| Step | Calculation |
| --- | --- |
| 1. Line subtotals | `line_subtotal = unit_price × quantity` |
| 2. Targeted discounts | Discounts limited to products or collections reduce their eligible lines. Percentages are rounded per line; fixed amounts are allocated across eligible lines |
| 3. Order-level discounts | Applied to the remaining merchandise value and allocated across all lines in proportion to their remaining value |
| 4. Net lines | `line_net = line_subtotal − line_discounts`, never below zero |
| 5. Shipping | The selected rate; a free-shipping discount reduces it to zero |
| 6. Taxes | Per line and per rate, on `line_net`; on shipping if the store taxes shipping (§10) |
| 7. Totals | `subtotal = Σ line_subtotal` · `discount_total = Σ discounts` · `shipping_total` · `tax_total = Σ tax` · `total = Σ line_net + net shipping + tax_total` (tax-exclusive stores) or `Σ line_net + net shipping` (tax-inclusive stores) |

### 2.2 Rounding and allocation

- Rounding is **half-up to the currency's minor unit**, applied at the line level for discounts and per tax line for taxes. The currency's exponent comes from a table (two decimals for most, zero or three for some).
- Splitting an amount across lines uses the **largest-remainder method**: each line gets the floor of its share and the leftover units go to the lines with the largest fractional parts. Allocations therefore always sum exactly to the amount split.
- The engine stamps its `calculation_version` on the result. Orders store it, so historical orders can always be explained even after rules evolve.

### 2.2.1 The engine (P4-WP1)

`calculateTotals` in `packages/pricing` (`@sb/pricing`) is the engine; `CALCULATION_VERSION` is 1. It computes on whole minor units as `bigint` and returns a `Result`: an input it cannot price (a currency that does not match the cart's, a quantity that is not a positive whole number, a negative amount, a percentage outside 0–10,000 basis points, a malformed rate, two lines or two discounts with one identifier, a discount on a line the cart does not have) or a result past the largest exact integer is an error, never a wrong number. These rules make §2.1 and §2.2 precise:

- **Ties.** Allocation gives a leftover unit to the largest remainder, and on equal remainders to the earlier line.
- **Targeted fixed amounts** are allocated across their eligible lines in proportion to what is left of each, like order-level discounts. Every discount stops at what is left of its lines, so the amount it reports is what it took.
- **"Buy X, get Y"** is a targeted discount: a line's units each hold the same share of what earlier discounts left of it, and the percentage of the units got is rounded per line (P6-WP2). It is new input, so `CALCULATION_VERSION` stays 1: no earlier input gives another result.
- **The order of discounts.** Targeted discounts in the order given, then order-level ones in the order given, then free shipping. A second free-shipping discount takes nothing.
- **Several inclusive rates.** The tax a price contains is `line_net − round(line_net ÷ (1 + Σ rates))`, split between the rates in proportion to them by largest remainder; with one rate, this is §10's formula. Exclusive rates are each `round(line_net × rate)`.
- **Totals.** `shipping_total` is the rate before its discount, and `discount_total` includes the shipping discount, so `total = subtotal − discount_total + shipping_total (+ tax_total when tax-exclusive)`. A line's `total` is its net plus its tax in a tax-exclusive store, and its net otherwise.
- **Rates** arrive as the database keeps them, `numeric(9,6)`, and are computed as exact millionths; tax lines carry the rate with six decimals. Percentages are basis points.
- **Not the engine's job:** eligibility and which lines a discount targets (§9), the destination's rates (§10) and the shipping rate (§11) are decided before it is called.

### 2.3 Worked example

Two lines — A: 2 × 19.99, B: 1 × 45.00 — a 10% order discount, shipping 5.00, 20% tax, shipping taxable. Amounts in minor units.

| | Tax-exclusive store | Tax-inclusive store |
| --- | --- | --- |
| Line subtotals | A 3998 · B 4500 → subtotal 8498 | Same |
| Discount 10% | 850, allocated A 400 · B 450 | Same |
| Net lines | A 3598 · B 4050 → 7648 | Same |
| Shipping | 500 | 500 |
| Tax | A 720 · B 810 · shipping 100 → 1630 | A 600 · B 675 · shipping 83 → 1358 (contained in the prices) |
| **Total** | 7648 + 500 + 1630 = **9778** | 7648 + 500 = **8148** |

This example is one of the golden test vectors.

### 2.4 Invariants (property-tested)

All amounts are non-negative integers · allocations sum to the amount allocated (each within one unit of its exact share) · `total` equals the sum of its parts · the same input always gives the same output · for a single rate, the tax-inclusive and tax-exclusive computations of the same net price agree within one minor unit per tax line.

## 3. Cart

The cart is the single mutable pre-order record and carries the checkout data: contact, addresses, chosen shipping rate, discount codes ([ADR-014](../adr/0001-foundational-decisions.md)).

```mermaid
stateDiagram-v2
    [*] --> active
    active --> locked: payment session created
    locked --> active: session cancelled, failed or expired, or cart edited
    locked --> completed: payment confirmed and order created
    active --> completed: manual payment method and order created
    active --> expired: no activity for the retention period
    completed --> [*]
    expired --> [*]
```

Rules:

- A guest cart is addressed by an opaque token stored in a first-party cookie; the database stores only its hash. A cart lives 30 days after its last visit (`CART_LIFETIME_DAYS`).
- A cart holds at most 100 lines of 9,999 units. An added line joins the line with the same variant and the same properties. A quantity may grow only to what is available of a variant that stops selling, counted over all the cart's lines; a smaller quantity is always accepted.
- Every change locks the cart's row, so concurrent changes of one cart apply one after the other and none is lost.
- Totals are **recomputed from live data on every read** while the cart is `active`. If a price or availability changed since the shopper last saw it, the response says so, once: the cart keeps what was seen, and the storefront keeps the notice until the shopper dismisses it.
- **Signing in** makes the cart of the device the customer's and merges it with the one they left on another (CRT-004, P4-WP3). The same variant with the same properties keeps the larger of the two quantities, so that a cart that is merged with a copy of itself does not double; other lines are added. The cart then has a new token, and the older one stops working: a device whose cookie holds it claims the cart again through its session.
- A line whose variant is no longer purchasable is flagged, left out of the totals, shown at its last price, and must be removed before checkout.
- Creating a payment session **locks** the cart: totals are frozen, stock is reserved, discount usage is claimed. Editing a locked cart cancels the open payment session first, releases everything, and returns the cart to `active`.
- `checkout_started_at` is set when the email is first captured; this is what makes a cart recoverable as an abandoned checkout (CHK-010).

### 3.1 Abandoned checkouts

As built in P6-WP3:

- **Detection.** Every ten minutes the worker looks in each store for open carts with an email and lines that nobody has changed or visited for the hours the checkout settings say (`recovery.afterHours`, 1 to 72, 10 by default). A cart is found once, and `checkout.abandoned` is recorded with it. One left more than seven days ago is not found any more, so a store that turns this on writes to nobody about old carts. A cart being paid for is not abandoned.
- **Who is written to.** The email is marketing, whatever a store calls it: only a shopper who agreed to marketing gets it, by the box at the checkout or before, and nobody who withdrew since. Consent is asked when the checkout is found abandoned and again as the email is sent. Whoever ticked the box becomes a customer of the store then, order or not, so that the link in the email can take the consent back. A shopper who has ordered in the meantime gets nothing. There is one email per cart, with `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058).
- **The link** is `/cart/restore/{cart}/{token}` on the store's host. The token is an HMAC over the cart's identifier under a key derived from `PREVIEW_TOKEN_KEYS`; the cart keeps its hash as a second proof, so the browser the cart was filled in keeps working. The storefront puts the cart into this browser's cookie and leads on to the checkout. A cart that was bought or deleted leads to the cart page, and the browser keeps the cart it has.
- **The discount** of the settings is named in the email and entered by the link while it can be used. A cart that has a code keeps its own.
- **Attribution.** The cart notes when the link's token first read it, which is when the checkout page opens: following the link alone does not count, because mail scanners do that. An order made of the cart after that was `recovered`; one made without it is `completed`.

## 4. Checkout and order creation

```mermaid
sequenceDiagram
    participant S as Shopper browser
    participant SF as Storefront server
    participant A as API
    participant P as Payment provider
    participant W as Worker
    S->>SF: Submit contact and delivery address
    SF->>A: PATCH cart
    A-->>SF: Cart with shipping rates and totals
    S->>SF: Choose shipping method
    SF->>A: PUT shipping rate
    A-->>SF: Final totals
    S->>SF: Continue to payment
    SF->>A: POST payment session with idempotency key
    A->>A: Lock cart, reserve stock, claim discount usage
    A->>P: Create payment for the exact total
    P-->>A: Payment reference and client secret
    A-->>SF: Payment session
    S->>P: Enter payment details in hosted fields and authenticate
    P-->>S: Result
    par Client return
        S->>SF: Return to the store
        SF->>A: POST complete
        A->>A: CompleteCheckout
    and Provider notification
        P->>A: Webhook payment succeeded
        A->>W: Enqueue verified event
        W->>W: CompleteCheckout
    end
    Note over A,W: The same idempotent use case. Exactly one order is created.
    A-->>SF: Order
    SF-->>S: Order status page
```

### 4.1 `CompleteCheckout`

One use case, called by both the client return and the provider notification. Step 1 is a read-only provider call made first, so that no lock or database connection is held during network I/O; steps 2 to 10 run in one database transaction.

1. Load the payment session and **ask the provider** for the payment's current status. Neither the client's word nor the webhook payload alone is trusted.
2. Open the transaction and lock the cart row (`SELECT … FOR UPDATE`).
3. If an order already exists for this cart, return it. *(Idempotency.)*
4. Verify that the payment is authorized or captured and that its amount and currency equal the cart's frozen total. On any mismatch, do not create an order; hand the payment to the reconciliation path (§12) and alert.
5. Take the next order number from the store's counter (row lock).
6. Insert the order, its lines, tax lines, discount lines and shipping line from the totals engine's breakdown, plus the payment transaction.
7. Convert stock reservations into commitments (§6).
8. Record the discount redemption, create or match the customer, mark the cart `completed`.
9. Insert `order.placed` — and `order.paid` if captured — into the outbox.
10. Commit and return the order.

The unique constraint on `(store_id, cart_id)` in `orders` is the database-level backstop: even two simultaneous executions cannot create two orders.

As built in P4-WP7 (the `checkout` and `orders` modules):

- Starting a payment writes the **whole order it would become** into the locked cart (`checkout_snapshot`): what the shopper agreed to is what is recorded, whatever changes in the catalog meanwhile. The cart is locked, its stock held and its discount claimed in one transaction, before the provider is asked. `expectedTotal`, the total the shopper saw, refuses the payment when it is no longer the total.
- `CompleteCheckout.settle` is the one way a payment becomes an order. The shopper's return, the event of a payment's outcome (from a notification or a check), a job 90 seconds after the end of the payment's time, and the hourly sweep all call it. It looks for the cart, then takes the money, then writes the order: an approved payment that nothing waits for is given back without having been taken where that is possible.
- **What the return address says is a hint.** Where it says that the shopper did not pay, a payment without an outcome is given up at the provider at once, which asks the provider again on the way; a payment that was made still becomes an order. Zarinpal needs this: after a refusal its inquiry goes on answering that the payment is at the bank.
- A cart with nothing to pay becomes an order without a payment method.

### 4.2 Manual payment methods

Cash on delivery and bank transfer have no provider payment. `complete` creates the order directly with financial status `pending`, and commits stock in the same transaction. If a "stop selling" variant has insufficient stock at that moment the request fails with `insufficient_stock` — no money has moved, so refusing is safe. Staff later record payment with "mark as paid".

### 4.3 Draft orders

Staff put an order together for a customer who asks by phone or message, at prices of their own where they say so, and send a link to pay it (ORD-008, P6-WP7).

- **A draft is a prepared cart.** `tenant.draft_orders` holds the number (`#D12`, from the store's counter), who made it and where it stands; the items, prices, address and shipping are a cart marked `is_prepared`. So the totals, the checkout, the payment and the order are those of every other sale, and nothing is computed twice.
- **Items** are variants, at the catalog's price or another, or the merchant's own: a title, a price, whether it is taxed and whether it ships. An own item becomes an order line without a product, and never touches stock.
- **Nothing is held** by a draft. Stock is reserved when the customer pays, as for any cart.
- **The customer changes nothing in it.** Lines, quantities, prices and codes answer `409` with `meta.reason` `prepared`; the storefront does not offer them. The address and contact can be entered or corrected, and shipping is chosen when it was not agreed on.
- **The link** is `/cart/restore/{cart}/{token}` (§3.1), its token an HMAC under a key of its own derived from `PREVIEW_TOKEN_KEYS`. It works until the draft is an order or is deleted. Whoever has it sees the order, like the order page. `draft_order.sent` emails it with the merchant's message.
- **Completing** (`POST /draft-orders/{id}/complete`) makes the order at once for what is paid elsewhere, now or later, under a payment name staff choose.
- A draft being paid for can be neither changed nor deleted (`being_paid`); one that became an order stays, with a link to it.

## 5. Payments

### 5.1 Model

- Merchants connect **their own** provider accounts ([ADR-008](../adr/0001-foundational-decisions.md)). The platform never holds shopper funds.
- Card data is entered only on the provider's or the bank's page, or in fields the provider hosts. Platform systems see a provider reference, the amount and the status — nothing else.
- Each provider is an adapter implementing `PaymentProvider`: create, retrieve, capture, cancel, refund, parse a notification. There is no update: an edited cart cancels its payment and starts another. Adapters declare capabilities (redirect or hosted fields, wallets, manual capture, full or partial refunds and their window, notifications).
- The reference provider is **Zarinpal** ([ADR-021](../adr/0021-zarinpal-reference-gateway.md)): the shopper pays on the bank's page. Its "paid" is `authorized` here and its verification is the capture. It takes rials only, so a store in another currency cannot turn it on.
- A store has at most one configuration per provider and mode, and one of a provider is on at a time: turning the live account on turns the test one off. Manual methods have no test mode. A method shoppers have paid with is turned off, not deleted.
- The second provider is **Zibal** ([ADR-024](../adr/0024-zibal-second-gateway.md)), with the same flow. Its payments are made in the mode in which money that nobody verifies goes back after 20 minutes, since it has no call to give one up. It has no refunds through the platform: staff record what they returned in its panel. A store can offer both gateways, and the checkout goes on with one when the other does not answer.
- A shared **conformance suite** runs the same scenarios against every adapter (PAY-008): in the pipeline against the fake provider and against stand-ins with the recorded answers of Zarinpal and Zibal, and by hand against their real test systems (`pnpm test:providers`). [Adding a payment provider](../engineering/04-payment-adapters.md) is the way to the next one.

### 5.2 Payment session states

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> requires_action: shopper authentication needed
    requires_action --> authorized: authentication succeeded
    pending --> authorized: authorized
    authorized --> captured: captured
    authorized --> canceled: voided before capture
    authorized --> failed: capture refused
    authorized --> expired: given back by the provider
    pending --> captured: authorized and captured in one step
    pending --> failed: declined
    requires_action --> failed: authentication failed
    requires_action --> captured: authorized and captured in one step
    requires_action --> expired: time limit reached
    pending --> canceled: cart edited or shopper left
    requires_action --> canceled: cart edited or shopper left
    pending --> expired: time limit reached
    captured --> [*]
    failed --> [*]
    canceled --> [*]
    expired --> [*]
```

Transitions are monotonic: a late or out-of-order notification can never move a session backwards.

A session moves by asking the provider, never by believing what a browser or a notification says. No transaction stays open during the call: a short lease on the session's row (`leased_until`) keeps a second worker or request off the same payment, and is given back in the same unit of work that records the answer. Every move that holds, takes, refuses or gives back money adds one row to `transactions`, in that unit too.

### 5.3 Provider notifications

1. The raw request is stored, then its signature is verified with the secret of the matching provider configuration.
2. The event is deduplicated by the provider's event identifier.
3. It is queued and processed asynchronously, serialized per payment.
4. Processing updates the session state and triggers `CompleteCheckout`, refund reconciliation, or nothing.

As built in P4-WP6: a notification with a wrong signature is kept as `rejected` and answered 401; a repeated one is kept as `duplicate` and answered as the first was. A provider that sends none, such as Zarinpal, is asked instead: when the shopper returns, and by the `payments.check` job until the payment ends. The nightly round asks about every payment that is past its time. Every outcome leads to `CompleteCheckout` (§4.1).

### 5.4 Capture modes

Automatic capture is the default: the checkout captures as soon as the payment is authorized. Manual capture is a store setting (Settings → Checkout; PAY-009, P6-WP7): the checkout authorizes, and staff take the money later.

As built in P6-WP7:

- **Only where it can be done.** An adapter declares `holdHours`, for how long a payment can wait. One that cannot, such as Zarinpal, whose unverified payments go back within minutes, takes its payments at once whatever the setting says, and the screen says which methods can wait.
- **The order is placed at the authorization**, `authorized`, with its stock committed and `capture_before`, the end of the hold. It can be fulfilled then, and cancelled only once the payment was given up.
- **Taking and giving up** (`POST /orders/{id}/capture`, `/void`) record what was asked (`payment_action`) and `order.payment_action_requested` in one transaction; the worker asks the provider outside any. The order says that it waits. A refusal clears the request and is told on the timeline (`capture_failed`), and staff can ask again.
- **Reminders.** Every hour (`scheduled.held_payments`) each store's held payments are looked at: as the end of the hold comes near, `order.capture_due` is told on the timeline, once, and emailed to the staff who hear of orders. A payment the provider gave back by itself makes the order `voided`.

## 6. Inventory

### 6.1 Quantities

For a tracked variant at a location:

| Quantity | Meaning |
| --- | --- |
| `on_hand` | Physically in stock |
| `committed` | Allocated to placed orders not yet fulfilled |
| `reserved` | Held by open payment sessions, with an expiry |
| `available` | `on_hand − committed − reserved` — what shoppers can buy |

Untracked variants skip all of this.

### 6.2 Operations

| Event | Effect | Ledger entry |
| --- | --- | --- |
| Staff adjustment | `on_hand ± n` | `adjustment`, with reason |
| Payment session created | `reserved + n` (only if `available ≥ n` for "stop selling" variants) | Reservation row |
| Session cancelled or expired | `reserved − n` | Reservation released |
| Order placed | `reserved − n`, `committed + n` | `sale` |
| Order placed with a manual method | `committed + n` directly | `sale` |
| Fulfillment | `on_hand − n`, `committed − n` | `fulfillment` |
| Cancellation of unfulfilled items | `committed − n` | `cancel` |
| Refund with restock of returned items | `on_hand + n` | `restock` |
| Refund of items that were not sent | `committed − n`; without restocking also `on_hand − n` | `cancel` |

Every change to `on_hand` or `committed` writes an `inventory_movements` row in the same transaction; the ledger always sums to the level (NFR-DATA-03).

A staff adjustment (P2-WP3) is a delta or a count; a count records the difference, and a count that matches records nothing. One request may change up to 100 variants at one location, all or none: it locks the variants' settings and then their levels (`FOR UPDATE`, in variant order, so that two requests cannot deadlock), decides every change, and only then writes the levels, their movements and an `inventory.level_changed` event each. For a "stop selling" variant a decrease may not take `available` below zero; a "continue selling" variant may go negative. Untracked variants cannot be adjusted.

### 6.3 No overselling

Reservation is one atomic statement. If it updates no row, there is not enough stock:

```sql
UPDATE tenant.inventory_levels
   SET reserved = reserved + $qty, updated_at = now()
 WHERE store_id = $store AND variant_id = $variant AND location_id = $location
   AND ($policy = 'continue' OR on_hand - committed - reserved >= $qty);
```

As built in P4-WP7, the levels of all the order's variants are locked in variant order, every one is decided, and only then are they written: with several lines, all are held or none, and two carts cannot deadlock.

A reaper job releases reservations whose payment session expired. If a reservation has expired by the time a successful payment is completed, the stock is re-acquired; if that is impossible for a "stop selling" variant, the order is still created (principle 5), marked **oversold** on its timeline, and the merchant is alerted. This can only happen when a payment succeeds after its session's time limit.

## 7. Order status

An order has three independent statuses.

**Financial status:**

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> authorized: payment authorized
    pending --> paid: payment captured or marked as paid
    authorized --> paid: captured
    authorized --> voided: authorization cancelled
    pending --> voided: cancelled before payment
    paid --> partially_refunded: partial refund
    partially_refunded --> partially_refunded: further partial refund
    partially_refunded --> refunded: remainder refunded
    paid --> refunded: full refund
```

**Fulfillment status:**

```mermaid
stateDiagram-v2
    [*] --> unfulfilled
    [*] --> not_required: nothing to ship
    unfulfilled --> partially_fulfilled: some items shipped
    unfulfilled --> fulfilled: all items shipped
    partially_fulfilled --> fulfilled: remaining items shipped
```

**Order status:** `open` ↔ `archived` (archiving hides finished orders from default views), and `open` → `cancelled`.

Every transition is validated, changes the order's `version`, appends a timeline event, and emits a domain event.

How staff change an order (P4-WP8, the `orders` module):

| Action | Allowed while | Result | Event |
| --- | --- | --- | --- |
| Cancel | `open`, not wholly fulfilled, no authorization held | `cancelled`; a pending payment becomes `voided`, a received one stays `paid` until refunded | `order.cancelled` |
| Archive · unarchive | `open` · `archived` | `archived` · `open` | `order.updated` |
| Mark as paid | payment `pending`, not `cancelled` | `paid`, with a `sale` of the whole total in `transactions` | `order.paid` |
| Change tags | always, at the version read | New tags | `order.updated` |
| Fulfill | `open`, units left to send, no refund waiting for the provider | `partially_fulfilled` or `fulfilled` (§8) | `order.fulfilled` |
| Change the tracking | always | New tracking on what was sent | `fulfillment.updated` |
| Refund | money received and not given back, no refund waiting for the provider | `partially_refunded` or `refunded` (§8), whatever the order's own status | `order.refunded` |
| Take the payment · give it up | payment `authorized`, nothing asked of it yet | `paid` · `voided`, once the provider has answered (§5.4) | `order.payment_action_requested`, then `order.paid` · `order.updated` |
| Add a note | always | A timeline entry; the order and its version stay | — |

A refused action answers `409`. The order's row is locked first, so of two actions at once the second one sees what the first did. Lists show open orders by default. A customer's order count, total spent and last order date follow in the worker: each event counts the customer's real orders again, without cancelled and test orders, so a late or repeated event does no harm.

## 8. Fulfillment, refunds and cancellation

**Fulfillment.** Staff select lines and quantities (never more than remains unfulfilled), optionally add carrier and tracking, and confirm. Stock moves from committed to gone, the fulfillment status is recalculated, and the shopper is notified. Tracking can be updated later, which notifies again. The shopper's order page shows each shipment with its tracking.

**Refund.**

1. The refund screen asks the API to **calculate** a proposal: selected lines and quantities, their share of discounts and taxes, optional shipping amount, and the maximum refundable amount.
2. On confirmation, a `pending` refund is recorded, with a `refund.requested` event in the same transaction. The worker calls the provider with the refund's identifier as the idempotency key, in no transaction.
3. On success the refund is `succeeded`, a successful transaction joins the ledger, `refunded_amount` and the financial status are updated, chosen items are restocked, and the shopper is notified.
4. When the provider refuses, the refund is `failed`, a failed transaction joins the ledger, and nothing else changes; staff can try again or pay the shopper back themselves. A provider that does not answer is asked again, after 5 seconds at first and at most every 15 minutes, with the same key: the refund stays `pending`.

The total refunded can never exceed the amount captured (a property-tested invariant). Orders paid by manual methods record refunds without a provider call.

As built in P4-WP9 (the `orders` module, `calculateRefund` in `packages/pricing`):

- **One refund at a time.** While one is `pending`, the order takes neither another refund nor a shipment (`409`, `meta.reason` `refund_pending`), and the database allows one pending refund per order. What is left to give back is therefore always known.
- **Shares.** A line's discount, tax and total are divided over its units so that all partial refunds together come to the line exactly, whatever their order. Staff may give another amount than the one suggested, from one minor unit up to what is left.
- **Who pays it back** is chosen: `provider`, or `manual`, which records at once what staff returned themselves. The preview says what the provider can do: `any` amount, only the `whole` payment (Zarinpal, for 30 minutes), or `none` and why (Zibal, always).
- **Units.** Units that were not sent are refunded first and are no longer to be sent; the others came back. Restocking returns both kinds to the available stock; without it the unsent ones leave the stock. When nothing is left to send, the fulfillment status follows.
- **Limit.** The stock of a product that needs no shipping stays committed after the sale, because nothing sends it.

**Invoices and packing slips** (ORD-006, P6-WP7). `POST /orders/{id}/documents/{type}` answers a PDF. An invoice gets its number and date the first time it is made and keeps both; it shows the order as it is now, refunds included. Its number is the order's, or one of its own, one after another without a gap, where the law asks for that (Settings → Invoices). The `PdfRenderer` port takes a document of plain blocks, and its adapter (pdfkit) lays it out in the store's language, mirrored for right-to-left ones, with fonts that ship with the server: Latin, Greek, Cyrillic, Arabic, Persian and Hebrew. The words are in English and Persian; other languages get English ones around their own contents.

**Export** (ORD-007). A bulk job of kind `order_export` writes the orders of the list's filters to a CSV file, a row for each line, with the order's own columns on every row.

**Cancellation.** Allowed while the order is not fully fulfilled. Staff choose whether to restock unfulfilled items and whether to refund (or void an uncaptured authorization). The order becomes `cancelled`, commitments for unfulfilled lines are released, and the shopper is notified. Without restocking, the units leave the stock instead of becoming available. The refund is a request of its own, after the cancellation, since it needs its own permission (`orders:refund`): the admin's dialog leads to it.

### 8.1 Risk and disputes

- **Risk** (PAY-010; P8-WP7). What a provider says of a payment (`risk`: `normal`, `elevated` or `high`, with its reasons) is kept with the payment and shown on the order. It decides nothing: the merchant looks before sending. A provider that says nothing leaves it empty, as Zarinpal and Zibal do.
- **Disputes** come in two ways. A provider with the capability `disputes` is asked for those of a payment whenever it notifies about it; the notification itself is not believed. What changed becomes `payment.disputed` and an entry of the order's timeline. For the others, staff record what the bank wrote to the merchant, and keep it up to date; one that a provider reports is the provider's to change.
- **No money moves by a dispute.** The order's payment status stays, and what is given back is a refund (§8). What the bank takes or returns is between the bank and the merchant.

## 9. Discounts

- A cart takes one discount code, and beside it the store's automatic discounts that combine with it (P6-WP2). "Buy X, get Y" is a kind of either.
- Eligibility — status, date range, minimum subtotal or quantity, target products or collections, usage limits — is checked when the code is applied, on every recalculation, and when the payment session is created.
- **Order of application** is the pipeline in §2.1: targeted discounts, then order-level discounts, then free shipping.
- **Usage limits are strict.** Usage is claimed with a conditional atomic update when the payment session is created, and released if the session is cancelled or expires. Per-customer limits are checked against the cart's email and customer.
- A discount can never make a line or the order negative.

How v1 works (P4-WP5, the `discounts` module):

- **Entering a code.** Codes are letters, digits, hyphens and underscores, in any case. A code that applies takes the place of the one the cart has. One that does not is refused with 422 `discount_not_applicable`, and the cart keeps what it had. `meta.reason` is `not_found`, `not_active`, `not_started`, `expired`, `usage_limit_reached`, `customer_limit_reached`, `no_eligible_items`, `minimum_subtotal` or `minimum_quantity`; the last two come with the minimum.
- **A code that stops applying stays on the cart**, takes nothing off, says why, and applies again once its conditions are met.
- **Minimums** count everything the cart can sell, before discounts, also for a discount limited to products or collections. **Free shipping** is always for the whole order.
- **Claiming** locks the discount's row, checks every condition again, raises `used_count` with a conditional update and writes the redemption, in one transaction. A cart claims a discount once: claiming again renews its redemption. **Releasing** deletes the redemption and lowers the count.
- **On signing in**, the code of the device's cart is kept, else the one of the cart it is merged with.
- **Automatic discounts** (DSC-003) have no code but a title, which shoppers read. Every recalculation tries those that are on and in their dates, at most 25 per store, and leaves out silently those whose conditions the cart does not meet.
- **Combining** (DSC-005). A discount is of one class by where it applies: `product` (chosen products or collections, and "buy X, get Y"), `order` or `shipping`. It names the classes it lets apply beside it, none by default, and two discounts combine when each allows the other's class. The cart's code comes first, then the automatic discounts from the lowest `priority` number on, on equal numbers the older first; each joins when it combines with all that are in already. Nothing else decides, so the same cart always gets the same discounts.
- **Unique codes** (DSC-007; P8-WP7). A discount can have no code of its own but batches of random ones, each for one order: at most 5,000 a batch and 100,000 a discount. Entering one is entering the discount; the use is claimed with the code in it, and a unique redemption per code keeps two carts from both having it (`usage_limit_reached`). A cancelled or expired payment gives the code back. Withdrawing a batch takes the codes nobody used, and the discount's own conditions and limits hold for all of them.
- **A code never makes a cart dearer.** One that does not combine with a better automatic discount is refused with `better_discount`, and the cart keeps what it had. What free shipping is worth is unknown before a rate is chosen, so such a code is then taken.
- **"Buy X, get Y"** (DSC-004) counts whole sets of `buyQuantity` units among the discount's target and `getQuantity` units among what is got; a unit counts once. It applies as often as whole sets fit, or as its limit per order allows, and takes its percentage off the cheapest units it can, on equal prices those of the earlier line. The totals engine chooses the units (`unitsGot` in `packages/pricing`), and a cart without a whole set is told `items_missing`. In the API it is the field `buyXGetY` beside a percentage `value`.
- **For whom.** A discount is for everyone, for segments, or for named customers. The last two need a shopper who has signed in (`sign_in_needed`, `not_eligible`): an email typed at the checkout proves nobody, and an answer that depended on it would tell whose it is. Membership is asked when the cart is recalculated and again when the use is claimed.
- **Several discounts are claimed together**, in the order of their identifiers, so that two checkouts never wait for each other; when one no longer applies, none is claimed.
- **The usage report** (DSC-006) is made from the orders of a period, cancelled and test orders left out: for each discount, how many orders have it, what it took off them, and their totals less their refunds.
- A discount that was used cannot be deleted, only turned off. Its limit may be lowered below its uses: nobody can use it then.

## 10. Taxes

- The **destination** determines the rate: shipping address, or billing address when nothing ships, or the store's address as the last fallback.
- Rates are looked up by country and, where defined, region: the country's own rates and those of the region are all charged. Several rates for one place are each recorded as a separate tax line and are additive (non-compounding) in v1.
- Variants marked non-taxable are excluded. Shipping is taxed when the store setting says so.
- Tax-exclusive stores: `tax = round(line_net × rate)`, added to the total. Tax-inclusive stores: `tax = line_net − round(line_net ÷ (1 + rate))`, already contained in the price.
- Before the destination is known, as in the cart, no tax is computed. The cart says whether tax is included in the prices or comes at checkout.
- The calculation sits behind `TaxProvider`, so an automated tax service can replace the rate tables later without touching the totals engine (TAX-004). The `tax` module's `StoreTaxes` answers the rates and settings in the form the engine takes.

## 11. Shipping rates

1. Find the store's shipping zone that contains the destination: its country, and its region where the zone names regions of that country. No zone means the store does not ship there: checkout stops with a clear message.
2. Keep the zone's active rates whose conditions match the cart — price-based rates compare against the discounted merchandise value; weight-based rates against the total weight of shippable lines. A range holds its minimum and not its maximum, so two ranges that meet never both match. No match is told apart from no zone.
3. Present them cheapest first; the shopper chooses one; the choice is stored on the cart as a snapshot.
4. Carts with no shippable lines skip this step (FUL-003).

The resolution is `ShippingQuotes` of the `shipping` module, behind `ShippingRateProvider`; the checkout (P4-WP7) asks it. A new store ships nowhere: its merchant adds the first zone.

**Pickup and local delivery** (FUL-004, P6-WP7) are offered beside the rates. A pickup place is offered for every address, also where the store ships nowhere. A delivery area is a country, a region of it, cities, the beginnings of postal codes, or several of these; both can ask for a smallest order. Their codes are `pickup:<id>` and `local_delivery:<id>`, and the order keeps `method` and the merchant's `instructions` (where and when), which the checkout, the order's page and its emails show. Fulfilling an order that is collected sends `ready_for_pickup` instead of a shipping confirmation.

### 11.1 Addresses

`@sb/core/addresses` is the one description of addresses by country (CHK-003), shared by the API, the admin and the storefront: which fields a country uses and in which order, what it calls them, which are required, its regions, and the pattern of its postal codes. The data is that of Google's libaddressinput (CC BY 4.0), generated by `pnpm gen:address-data` and committed.

- An address is **normalized**, then checked: spaces trimmed, the postal code in capitals, the region by its ISO 3166-2 part whichever of its names was given.
- The API is the check that counts. The forms use the same functions to show the right fields and to answer at once.
- An address saved before P4-WP4 stays as it is until someone edits it.

## 12. Edge cases and failure handling

| Situation | Behavior |
| --- | --- |
| Shopper edits the cart in another tab during payment | The edit cancels the open payment session, releases stock and discount usage, and unlocks the cart. The payment page detects this and restarts from the new totals. A cart that has been paid for refuses the edit (`cart_locked`), and so does one whose provider cannot be reached to give the payment up (`provider_unavailable`) |
| Payment succeeds but the shopper never returns | The provider notification completes the order. The confirmation email links to the order status page |
| The shopper returns before the notification arrives | `complete` verifies with the provider and creates the order. The later notification is a no-op |
| Duplicate or out-of-order notifications | Deduplicated by event identifier; state transitions are monotonic; `CompleteCheckout` is idempotent |
| Payment succeeds for a session that was cancelled or expired | If the cart is unchanged since the session was created, complete normally. Otherwise reverse the payment automatically (void or refund), alert, and email the shopper |
| Amount or currency mismatch at completion | No order. Payment reversed automatically. High-severity alert — this indicates a defect or tampering |
| Reservation expired before a late successful payment | Re-acquire stock; if impossible, create the order flagged oversold and alert the merchant |
| Provider unavailable when creating a session | `provider_unavailable`. The cart opens again at once. A circuit breaker hides that method for 30 seconds after three calls in a row without an answer, in each process on its own; other methods remain |
| Process crash during completion | The transaction rolls back. The retry (client or queue) repeats it safely |
| Double click on "Pay" | One idempotency key per payment attempt; the second request returns the first result |
| Price changes while a product is in the cart | Carts recalculate from live prices until locked. The shopper sees the change before paying |
| Product archived or deleted while in the cart | The line is flagged unavailable and must be removed |
| Store suspended during checkout | New payment sessions are refused. Payments already in flight still complete |
| Refund refused by the provider | Refund marked failed; order unchanged; staff may retry |
| Provider does not answer a refund | Refund stays pending and is asked for again with the same key |
| Test mode | Sandbox credentials only; orders flagged as test and excluded from analytics; test and live credentials are stored separately. The admin says on every page whether payments are in test or live mode, and marks test orders in the list and on their page (P4-WP11) |

**Reconciliation** (P4-WP12) looks from both sides, because either can be the one that knows:

- *From the provider*, every hour with the checkout sweep: each payment method a store used in the last three days is asked for the payments it holds (`PaymentProvider.held`; Zarinpal's list of unverified payments, at most the last 100). A payment still open here is settled like any other. One that had ended here has no cart waiting for it, and goes back.
- *From the platform*, every five minutes across all stores: money that was taken or held more than five minutes ago and has no order, and refunds without an answer for more than an hour, are given to the worker again (`scheduled.payment_integrity`). The same query is the metric of the order-integrity objective.
- *By hand*, when neither helps: `pnpm platform payments stuck` and `payments mark-returned` ([runbook](../operations/payment-anomalies.md)).

An order is never made of a payment whose money went back, whoever gave it back; its cart opens again. Payments without an order, payments given back and oversold orders are metrics with alerts (NFR-OBS-03; [infrastructure §8–9](08-infrastructure-and-operations.md)). Not built: the email to a shopper whose payment was reversed; until then the runbook has the merchant told.

## 13. Notifications triggered

| Event | Email | Recipient |
| --- | --- | --- |
| `order.placed` | Order confirmation | Shopper |
| `order.placed` | New order | Staff who opted in |
| `order.fulfilled`, `fulfillment.updated` | Shipping confirmation, shipping update | Shopper |
| `order.refunded` | Refund notification | Shopper |
| `order.cancelled` | Cancellation notice | Shopper |
| Shopper sign-in requested | One-time sign-in code | Shopper |
| `order.fulfilled` of an order that is collected (P6-WP7) | Ready to collect | Shopper |
| `draft_order.sent` (P6-WP7) | The payment link of a draft order | Its customer |
| `order.capture_due` (P6-WP7) | A held payment ends soon | Staff who opted in to new orders |
| `review.requested` (P6-WP8) | What they think of what they received, with a link to the page where they write it | Shopper who agreed to marketing |
| `inventory.stock_low` (P6-WP8) | What fell to its threshold, up to 50 variants and how many more | Staff who opted in |
| `checkout.abandoned` (P6-WP3) | Recovery email with a link that restores the cart (§3.1) | Shopper who agreed to marketing |

Each send is deduplicated by event and recipient, logged, and retried on provider failure. Email delivery never blocks or fails an order.

As built in P4-WP10 (the `notifications` module; [ADR-022](../adr/0022-email-over-any-smtp-relay.md)):

- The subscriber `notifications.order_emails` writes one row of `email_messages` for each recipient, in the event's own transaction, under the key `<event>:<type>:<shopper or user>`. An event delivered again adds nothing. Each row is one job on the `email` queue.
- The job takes the row for two minutes, writes the email from what the order is at that moment, asks the mail server with no transaction open, and records the answer. Ten attempts span about an hour and a half. A refused address is `failed` at once.
- **An email can arrive twice in one case:** a worker stops after the mail server accepted it and before that was recorded. Both copies carry the same `Message-ID`.
- **The order of arrival is not promised.** Each email is sent and tried again by itself, so one that waits does not hold the others. Two that were asked for moments apart can arrive the other way around.
- **Shoppers** are written to in the language they bought in, under the store's name (or the sender name of Settings → Notifications), logo and theme color. The button leads to the order's status page, or to the carrier when the shipment has a tracking link. The order's own instructions for paying are in the confirmation. A cancellation gives its reason only when that is the shopper's wish, missing stock or a missing payment; a suspicion of fraud is not mentioned.
- **Staff** who may see orders choose for themselves whether they are told of new ones: owners are until they say no, everyone else is not until they say yes. They are written to in the language of their account. Someone who has left by the time of sending gets nothing.
- **The sign-in code** is still made by the worker as it is sent. The log has the email without the code.
- **From the merchant's own address** (NTF-003, P7-WP8): in Settings → Notifications a merchant names an address at a domain of theirs and creates one TXT record, the public half of a key made for the store. The worker looks for it each minute at first and less often later, and gives up after 14 days. From then on emails to shoppers have that address in `From` and its signature (DKIM), which is what DMARC asks for; staff's emails and the sign-in of merchants stay the platform's. The envelope and the `Message-ID` stay the platform's too, so that returned emails are still read. If the record is gone for six hours, emails come from the platform's address again.
- **Whoever calls an email spam** gets no more marketing from that store: the consent is withdrawn with the source `complaint`. Emails about an order still go out. How many come back or are called spam is counted (`sb.notifications.emails`) and watched ([email delivery](../operations/email-delivery.md)).
- **Test orders** send the same emails as others.
- **In the merchant's own words** (NTF-002, P6-WP6): the subject, the title and the text of each email can be written per language in Settings → Notifications, with `{{variables}}` of a list per email. An email uses the words of its language, then of the language without its region, then the platform's. The rest of the layout (items, totals, buttons) stays the platform's, in English where the platform does not speak the language. The logo, the color and the footer are settings of the store.
- **Not sent:** a payment that was reversed because the stock was gone (§4) has no email; the checkout page says so.

### 13.1 Reviews (CAT-011, P6-WP8)

- **Who can review.** Whoever holds the address of an order's page, so every review is of a purchase. A product can be reviewed once a part of it was sent, or once the order is paid when nothing is sent. A test, cancelled or refunded order has nothing to review, and a line that was returned whole neither.
- **What is seen.** A review waits for staff, or only one that looks like spam does: with a link, mostly in capitals, or repeating itself. The store chooses in Settings → Reviews. A shopper can change a review at any time; one that staff turned down waits again.
- **Asking.** Off until the merchant turns it on. Once a day the worker takes the orders that were sent the chosen number of days ago (14 to begin with) and asks each once. The email is marketing: it goes to shoppers who agreed to that, says how to get no more, and is not sent about what was reviewed already.
- **The rating** of a product is the average of what shoppers see, to one decimal place. It is on product cards, the product's page and in its structured data (`aggregateRating`).

## 14. Mandatory tests

These are non-negotiable gates for the work packages that implement this document ([Testing strategy §5](../engineering/02-testing-strategy.md#5-mandatory-suites)):

1. Golden vectors and property tests for the totals engine, at 95% branch coverage or better.
2. Concurrency test: many shoppers buying the last units — never more orders than stock for "stop selling" variants.
3. Idempotency test: simultaneous client return and provider notification, plus duplicated notifications — exactly one order.
4. Usage-limit test: concurrent redemptions never exceed the limit.
5. Refund property test: total refunded never exceeds the captured amount.
6. Ledger consistency: movements always sum to levels after any sequence of operations.
7. Fault injection: crash at each step of `CompleteCheckout`; provider timeouts; delayed and reordered notifications.
8. Provider conformance suite for every payment adapter.
