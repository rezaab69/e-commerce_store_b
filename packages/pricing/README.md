# @sb/pricing

The totals engine and money arithmetic (commerce flows §2, ADR-011): one pure implementation that the cart, the checkout and the order all use, so the amounts a shopper sees are the amounts an order stores. It performs no I/O and depends only on `@sb/core` (engineering standards §1).

| Module      | Provides                                                                                                                                            | Specification                     |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `money.ts`  | `addMoney`, `subtractMoney`, `sumMoney`, `multiplyMoney` and `allocateMoney` (largest remainder) on `Money`                                         | Commerce flows §2.2               |
| `rates.ts`  | `parseTaxRate` and `taxRateDecimal`: tax rates as exact millionths, as numeric(9,6) keeps them                                                      | Commerce flows §10; data model §1 |
| `totals.ts` | `calculateTotals`: the pipeline of §2.1, returning every line, discount, shipping and tax amount and the totals, stamped with `CALCULATION_VERSION` | Commerce flows §2                 |
| `buy-x-get-y.ts` | `unitsGot`: how often "buy X, get Y" applies to a cart, and which units it reduces | Commerce flows §9 |
| `subscriptions.ts` | `upgradeCharge`, `newPeriodCharge`, `unusedPart` and `invoiceAmounts`: what a merchant pays the platform, rounded in their favour to whole rials | ADR-025 |
| `price-changes.ts` | `changePrice`: a price set, or raised or lowered by an amount or a percentage, for bulk edits | P8-WP7 |
| `units.ts`  | Whole minor units on `bigint`: rounding half up and allocation, under the two above                                                                 | Commerce flows §2.2               |

The currency exponents and the `Money` type are in `@sb/core`; amounts are formatted for people by `@sb/i18n` (`createFormatters`) and the theme SDK's `Money`.

## Rules

- Every amount is computed here. The shared ESLint configuration refuses arithmetic on amount fields (`amount`, `…Amount`) in every other package (P4.1.5).
- No floating point touches an amount: amounts times rates are computed on `bigint` and rounded half up to the minor unit once, where §2.2 says.
- Expected failures, such as a currency that does not match or an amount past the largest exact integer, are returned as a `Result`. A thrown `RangeError` from the money operations means a defect in the caller.
- A change that can change any result increases `CALCULATION_VERSION` and comes with golden vectors of the new behavior; orders keep the version they were computed with.

## Tests

- `totals.test.ts`: golden vectors with hand-worked results, among them the worked example of commerce flows §2.3 in both kinds of store, and currencies with zero, two and three decimal places.
- `totals.property.test.ts`: the invariants of §2.4 over generated carts (fast-check).
- Coverage floors are 95% on every metric (testing strategy §4).

| Command                               | Does                                        |
| ------------------------------------- | ------------------------------------------- |
| `pnpm --filter @sb/pricing test`      | Golden vectors, property tests and coverage |
| `pnpm --filter @sb/pricing typecheck` | Type-checks the package                     |
| `pnpm --filter @sb/pricing lint`      | ESLint with type-aware rules                |
