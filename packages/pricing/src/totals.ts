// The totals engine (commerce flows §2): one pure function for the cart, the checkout and the
// order, which returns every intermediate amount, so that what a shopper sees and what an order
// stores are the same numbers. The steps of §2.1 in order: line subtotals; targeted discounts,
// percentages rounded per line and fixed amounts allocated; order-level discounts, allocated across
// the lines by what is left of them; net lines; shipping, which a free-shipping discount clears;
// taxes per line and per rate on the net, and on shipping when the store taxes it; the totals.
//
// It works on whole minor units as `bigint`, so no step overflows or rounds by accident, and every
// amount is non-negative. Eligibility (dates, limits, minimums) and which lines a discount targets
// are decided before it is called (§9); the rates are those of the destination (§10).
import { type CurrencyCode, err, type Money, ok, type Result } from '@sb/core';

import { type BuyXGetY, unitsGot } from './buy-x-get-y.ts';
import { moneyOf } from './money.ts';
import { BASIS_POINTS, MILLION, parseTaxRate, taxRateDecimal } from './rates.ts';
import { allocateBy, roundHalfUp, sumUnits } from './units.ts';

/**
 * Stamped on every result and stored with each order (commerce flows §2.2), so that an order can
 * be explained after the rules change. It increases with every change that can change a result.
 */
export const CALCULATION_VERSION = 1;

export interface PricingLine {
  readonly id: string;
  readonly unitPrice: Money;
  /** A positive whole number. */
  readonly quantity: number;
  readonly taxable: boolean;
}

/** The whole order, or the cart lines a targeted discount applies to. */
export type DiscountTarget = 'order' | { readonly lineIds: readonly string[] };

interface DiscountBase {
  readonly id: string;
  readonly code: string | null;
  readonly title: string;
}

export interface PercentageDiscount extends DiscountBase {
  readonly kind: 'percentage';
  /** From 0 to 10,000: 1,000 is 10%. */
  readonly percentageBps: number;
  readonly target: DiscountTarget;
}

export interface FixedAmountDiscount extends DiscountBase {
  readonly kind: 'fixed_amount';
  readonly amount: Money;
  readonly target: DiscountTarget;
}

/** Off the units got, whose lines and number are its own (DSC-004). */
export interface BuyXGetYDiscount extends DiscountBase, BuyXGetY {
  readonly kind: 'buy_x_get_y';
  /** From 0 to 10,000: 10,000 gives them free. */
  readonly percentageBps: number;
}

export interface FreeShippingDiscount extends DiscountBase {
  readonly kind: 'free_shipping';
}

export type PricingDiscount =
  PercentageDiscount | FixedAmountDiscount | BuyXGetYDiscount | FreeShippingDiscount;

export interface PricingShipping {
  readonly title: string;
  readonly code: string;
  readonly amount: Money;
}

export interface PricingTaxRate {
  readonly name: string;
  /** As the database keeps it, numeric(9,6): `'0.2'` or `'0.200000'` for 20%. */
  readonly rate: string;
}

export interface PricingTaxSettings {
  /** The store's prices contain their tax (commerce flows §10). */
  readonly pricesIncludeTax: boolean;
  readonly taxShipping: boolean;
  /** The destination's rates, additive and not compounding; none when nothing is taxed there. */
  readonly rates: readonly PricingTaxRate[];
}

export interface PricingInput {
  readonly currency: CurrencyCode;
  readonly lines: readonly PricingLine[];
  readonly discounts: readonly PricingDiscount[];
  /** The rate the shopper chose; `null` before a choice, or when nothing ships. */
  readonly shipping: PricingShipping | null;
  readonly tax: PricingTaxSettings;
}

export type PricingError =
  | 'currency_mismatch'
  | 'invalid_quantity'
  | 'invalid_amount'
  | 'invalid_percentage'
  | 'invalid_rate'
  | 'duplicate_line'
  | 'duplicate_discount'
  | 'unknown_line'
  | 'amount_out_of_range';

export interface TaxLineBreakdown {
  readonly name: string;
  /** Six decimals, as numeric(9,6) writes it. */
  readonly rate: string;
  readonly amount: Money;
}

export interface DiscountAllocation {
  readonly discountId: string;
  readonly amount: Money;
}

export interface LineBreakdown {
  readonly id: string;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly subtotal: Money;
  /** Every discount's share of this line. */
  readonly discount: Money;
  readonly net: Money;
  readonly tax: Money;
  /** The net with its tax: plus the tax in a tax-exclusive store, the net itself otherwise. */
  readonly total: Money;
  /** In the order the discounts were applied; shares of zero are left out. */
  readonly discountAllocations: readonly DiscountAllocation[];
  /** One per rate on a taxable line, none on another. */
  readonly taxLines: readonly TaxLineBreakdown[];
}

export interface ShippingBreakdown {
  readonly title: string;
  readonly code: string;
  readonly amount: Money;
  readonly discount: Money;
  readonly net: Money;
  readonly tax: Money;
  readonly taxLines: readonly TaxLineBreakdown[];
}

export interface DiscountBreakdown {
  readonly id: string;
  readonly code: string | null;
  readonly title: string;
  readonly kind: PricingDiscount['kind'];
  /** Where it applied, as `order_discount_lines.target` records it. */
  readonly target: 'line' | 'order' | 'shipping';
  readonly amount: Money;
}

export interface TotalsBreakdown {
  readonly calculationVersion: number;
  readonly currency: CurrencyCode;
  readonly taxesIncluded: boolean;
  readonly lines: readonly LineBreakdown[];
  readonly shipping: ShippingBreakdown | null;
  /** In the order they were given. */
  readonly discounts: readonly DiscountBreakdown[];
  /** Each rate's tax over the lines and shipping. */
  readonly taxLines: readonly TaxLineBreakdown[];
  /** The lines' subtotals. */
  readonly subtotal: Money;
  /** Every discount, those on shipping included. */
  readonly discountTotal: Money;
  /** The shipping rate before its discount. */
  readonly shippingTotal: Money;
  readonly taxTotal: Money;
  /** The nets of the lines and of shipping, plus the tax in a tax-exclusive store. */
  readonly total: Money;
}

interface Rate {
  readonly name: string;
  readonly decimal: string;
  readonly millionths: bigint;
}

interface LineState {
  readonly line: PricingLine;
  readonly subtotal: bigint;
  remaining: bigint;
  readonly allocations: { discountId: string; amount: bigint }[];
}

/** The lines a discount names. */
function poolsOf(discount: PricingDiscount): readonly DiscountTarget[] {
  if (discount.kind === 'free_shipping') return [];
  return discount.kind === 'buy_x_get_y' ? [discount.buy, discount.get] : [discount.target];
}

function isWholeSet({ buyQuantity, getQuantity, maxApplications }: BuyXGetY): boolean {
  return [buyQuantity, getQuantity, maxApplications ?? 1].every(
    (count) => Number.isSafeInteger(count) && count >= 1,
  );
}

function validate(input: PricingInput): Result<readonly Rate[], PricingError> {
  const { currency } = input;
  const amounts = [
    ...input.lines.map((line) => line.unitPrice),
    ...input.discounts.flatMap((discount) =>
      discount.kind === 'fixed_amount' ? [discount.amount] : [],
    ),
    ...(input.shipping === null ? [] : [input.shipping.amount]),
  ];
  if (amounts.some((amount) => amount.currency !== currency)) return err('currency_mismatch');
  if (amounts.some((amount) => amount.amount < 0)) return err('invalid_amount');
  if (input.lines.some(({ quantity }) => !Number.isSafeInteger(quantity) || quantity < 1)) {
    return err('invalid_quantity');
  }
  const lineIds = new Set(input.lines.map((line) => line.id));
  if (lineIds.size !== input.lines.length) return err('duplicate_line');
  if (new Set(input.discounts.map((discount) => discount.id)).size !== input.discounts.length) {
    return err('duplicate_discount');
  }
  for (const discount of input.discounts) {
    if (
      (discount.kind === 'percentage' || discount.kind === 'buy_x_get_y') &&
      (!Number.isSafeInteger(discount.percentageBps) ||
        discount.percentageBps < 0 ||
        discount.percentageBps > 10_000)
    ) {
      return err('invalid_percentage');
    }
    if (discount.kind === 'buy_x_get_y' && !isWholeSet(discount)) return err('invalid_quantity');
    const named = poolsOf(discount).flatMap((pool) => (pool === 'order' ? [] : pool.lineIds));
    if (named.some((id) => !lineIds.has(id))) return err('unknown_line');
  }
  const rates: Rate[] = [];
  for (const { name, rate } of input.tax.rates) {
    const parsed = parseTaxRate(rate);
    if (!parsed.ok) return err('invalid_rate');
    rates.push({
      name,
      decimal: taxRateDecimal(parsed.value),
      millionths: BigInt(parsed.value.millionths),
    });
  }
  return ok(rates);
}

/** Takes `amount` off the lines in proportion to what is left of each, and records the shares. */
function applyAcross(states: readonly LineState[], discountId: string, amount: bigint): void {
  for (const { item: state, share } of allocateBy(amount, states, (line) => line.remaining)) {
    if (share === 0n) continue;
    state.remaining -= share;
    state.allocations.push({ discountId, amount: share });
  }
}

/** Applies a percentage or fixed-amount discount to its lines; returns the amount it took. */
function applyDiscount(
  discount: PercentageDiscount | FixedAmountDiscount,
  eligible: readonly LineState[],
): bigint {
  const remaining = sumUnits(eligible.map((state) => state.remaining));
  if (discount.kind === 'fixed_amount') {
    // A discount never makes a line negative (§9): it stops at what is left.
    const amount = BigInt(discount.amount.amount);
    const taken = amount < remaining ? amount : remaining;
    applyAcross(eligible, discount.id, taken);
    return taken;
  }
  const bps = BigInt(discount.percentageBps);
  if (discount.target === 'order') {
    const taken = roundHalfUp(remaining * bps, BASIS_POINTS);
    applyAcross(eligible, discount.id, taken);
    return taken;
  }
  // A targeted percentage is rounded per line (§2.1, step 2).
  let taken = 0n;
  for (const state of eligible) {
    const share = roundHalfUp(state.remaining * bps, BASIS_POINTS);
    if (share === 0n) continue;
    state.remaining -= share;
    state.allocations.push({ discountId: discount.id, amount: share });
    taken += share;
  }
  return taken;
}

/**
 * Applies "buy X, get Y": its percentage of what is left of the units got, a line's units each
 * holding the same share of it, rounded per line. Returns the amount it took.
 */
function applyUnits(discount: BuyXGetYDiscount, states: readonly LineState[]): bigint {
  const units = unitsGot(
    discount,
    states.map(({ line }) => line),
  );
  let taken = 0n;
  for (const state of states) {
    const got = BigInt(units.get(state.line.id) ?? 0);
    const share = roundHalfUp(
      state.remaining * got * BigInt(discount.percentageBps),
      BigInt(state.line.quantity) * BASIS_POINTS,
    );
    if (share === 0n) continue;
    state.remaining -= share;
    state.allocations.push({ discountId: discount.id, amount: share });
    taken += share;
  }
  return taken;
}

/** Where a discount applies, as `order_discount_lines.target` records it. */
function targetOf(discount: PricingDiscount): DiscountBreakdown['target'] {
  if (discount.kind === 'free_shipping') return 'shipping';
  if (discount.kind === 'buy_x_get_y') return 'line';
  return discount.target === 'order' ? 'order' : 'line';
}

/** A rate, and its tax over the lines and shipping so far. */
interface RateTotal {
  readonly rate: Rate;
  amount: bigint;
}

/** One rate's tax on one line or on shipping. */
interface TaxShare {
  readonly rate: Rate;
  readonly amount: bigint;
}

/**
 * The tax of `net` per rate (commerce flows §10), added to the rates' totals. Tax-exclusive:
 * `round(net × rate)` each. Tax-inclusive: the tax the price contains,
 * `net − round(net ÷ (1 + Σ rates))`, split between the rates in proportion to them; with one
 * rate, that is §10's formula exactly.
 */
function taxPerRate(net: bigint, totals: readonly RateTotal[], included: boolean): TaxShare[] {
  const combined = sumUnits(totals.map((total) => total.rate.millionths));
  const shares = included
    ? allocateBy(
        net - roundHalfUp(net * MILLION, MILLION + combined),
        totals,
        (total) => total.rate.millionths,
      )
    : totals.map((total) => ({
        item: total,
        share: roundHalfUp(net * total.rate.millionths, MILLION),
      }));
  const taxes: TaxShare[] = [];
  for (const { item, share } of shares) {
    item.amount += share;
    taxes.push({ rate: item.rate, amount: share });
  }
  return taxes;
}

/** The totals of `input`, every intermediate amount included (commerce flows §2). */
export function calculateTotals(input: PricingInput): Result<TotalsBreakdown, PricingError> {
  const validated = validate(input);
  if (!validated.ok) return validated;
  const rates = validated.value;
  const { currency } = input;
  const included = input.tax.pricesIncludeTax;

  // 1. Line subtotals.
  const states: LineState[] = input.lines.map((line) => {
    const subtotal = BigInt(line.unitPrice.amount) * BigInt(line.quantity);
    return { line, subtotal, remaining: subtotal, allocations: [] };
  });

  // 2–3. Targeted discounts, then order-level ones; 5. free shipping clears what shipping is left.
  const shippingAmount = input.shipping === null ? 0n : BigInt(input.shipping.amount.amount);
  let shippingRemaining = shippingAmount;
  const applied = input.discounts.map((discount) => ({
    discount,
    target: targetOf(discount),
    taken: 0n,
  }));
  // Targeted discounts first, then order-level ones, then free shipping; each group in the order
  // given (`Object.groupBy` keeps it).
  const byTarget = Object.groupBy(applied, (entry) => entry.target);
  for (const entry of [
    ...(byTarget.line ?? []),
    ...(byTarget.order ?? []),
    ...(byTarget.shipping ?? []),
  ]) {
    const { discount } = entry;
    if (discount.kind === 'free_shipping') {
      entry.taken = shippingRemaining;
      shippingRemaining = 0n;
      continue;
    }
    if (discount.kind === 'buy_x_get_y') {
      entry.taken = applyUnits(discount, states);
      continue;
    }
    const { target } = discount;
    const eligible =
      target === 'order'
        ? states
        : states.filter((state) => target.lineIds.includes(state.line.id));
    entry.taken = applyDiscount(discount, eligible);
  }

  // 4. Net lines, and 6. their taxes.
  const rateTotals: RateTotal[] = rates.map((rate) => ({ rate, amount: 0n }));
  const taxesOf = (net: bigint, taxable: boolean): TaxShare[] => {
    if (!taxable) return [];
    return taxPerRate(net, rateTotals, included);
  };
  const lines = states.map((state) => ({
    ...state,
    taxes: taxesOf(state.remaining, state.line.taxable),
  }));
  const shippingTaxes =
    input.shipping === null ? [] : taxesOf(shippingRemaining, input.tax.taxShipping);

  // 7. Totals.
  const subtotal = sumUnits(states.map((state) => state.subtotal));
  const lineDiscounts = sumUnits(states.map((state) => state.subtotal - state.remaining));
  const discountTotal = lineDiscounts + (shippingAmount - shippingRemaining);
  const taxTotal = sumUnits(rateTotals.map((total) => total.amount));
  const nets = sumUnits(states.map((state) => state.remaining)) + shippingRemaining;
  const total = included ? nets : nets + taxTotal;
  // Every amount of the result is at most this sum, so one check covers them all.
  if (subtotal + shippingAmount + taxTotal > BigInt(Number.MAX_SAFE_INTEGER)) {
    return err('amount_out_of_range');
  }

  const toMoney = (amount: bigint) => moneyOf(amount, currency);
  const taxLinesOf = (shares: readonly TaxShare[]): TaxLineBreakdown[] =>
    shares.map(({ rate, amount }) => ({
      name: rate.name,
      rate: rate.decimal,
      amount: toMoney(amount),
    }));
  return ok({
    calculationVersion: CALCULATION_VERSION,
    currency,
    taxesIncluded: included,
    lines: lines.map((state) => {
      const tax = sumUnits(state.taxes.map((share) => share.amount));
      return {
        id: state.line.id,
        quantity: state.line.quantity,
        unitPrice: state.line.unitPrice,
        subtotal: toMoney(state.subtotal),
        discount: toMoney(state.subtotal - state.remaining),
        net: toMoney(state.remaining),
        tax: toMoney(tax),
        total: toMoney(included ? state.remaining : state.remaining + tax),
        discountAllocations: state.allocations.map(({ discountId, amount }) => ({
          discountId,
          amount: toMoney(amount),
        })),
        taxLines: taxLinesOf(state.taxes),
      };
    }),
    shipping:
      input.shipping === null
        ? null
        : {
            title: input.shipping.title,
            code: input.shipping.code,
            amount: input.shipping.amount,
            discount: toMoney(shippingAmount - shippingRemaining),
            net: toMoney(shippingRemaining),
            tax: toMoney(sumUnits(shippingTaxes.map((share) => share.amount))),
            taxLines: taxLinesOf(shippingTaxes),
          },
    discounts: applied.map(({ discount, target, taken }) => ({
      id: discount.id,
      code: discount.code,
      title: discount.title,
      kind: discount.kind,
      target,
      amount: toMoney(taken),
    })),
    // The rates that applied to a line or to shipping; none when nothing was taxable.
    taxLines:
      lines.some((line) => line.taxes.length > 0) || shippingTaxes.length > 0
        ? taxLinesOf(rateTotals)
        : [],
    subtotal: toMoney(subtotal),
    discountTotal: toMoney(discountTotal),
    shippingTotal: toMoney(shippingAmount),
    taxTotal: toMoney(taxTotal),
    total: toMoney(total),
  });
}
