// What a refund comes to (PAY-004; commerce flows §8): the units staff choose, with their share of
// the line's price, discounts and tax, and what is given back of the shipping.
//
// The share of the first n units of a line is the floor of its exact share, and a refund is the
// difference between what will and what had been given back. So the refunds of a line add up to
// the line exactly, in whatever steps its units come back.
import { type CurrencyCode, err, type Money, money, ok, type Result } from '@sb/core';

import { addMoney, moneyOf, subtractMoney, sumMoney } from './money.ts';

interface RefundableLine {
  readonly id: string;
  readonly quantity: number;
  /** The units given back before. */
  readonly refundedQuantity: number;
  readonly subtotal: Money;
  readonly discount: Money;
  readonly tax: Money;
}

export interface RefundInput {
  readonly currency: CurrencyCode;
  /** The prices contain their tax. */
  readonly taxesIncluded: boolean;
  readonly lines: readonly RefundableLine[];
  /** `null` when nothing shipped. */
  readonly shipping: {
    readonly amount: Money;
    readonly discount: Money;
    readonly tax: Money;
  } | null;
  /** What was given back of the shipping before, with its tax. */
  readonly refundedShipping: Money;
  readonly captured: Money;
  /** Everything given back before, whatever for. */
  readonly refunded: Money;
  readonly selected: readonly { readonly lineId: string; readonly quantity: number }[];
  /** What to give back of the shipping, with its tax. */
  readonly shippingAmount: Money;
}

export type RefundError =
  | {
      readonly code: 'unknown_line' | 'duplicate_line' | 'invalid_quantity';
      /** Which of `selected`. */
      readonly index: number;
    }
  | { readonly code: 'invalid_shipping_amount' };

interface RefundLineBreakdown {
  readonly id: string;
  readonly quantity: number;
  readonly subtotal: Money;
  readonly discount: Money;
  readonly tax: Money;
  /** What the shopper paid for these units. */
  readonly total: Money;
}

export interface RefundBreakdown {
  readonly lines: readonly RefundLineBreakdown[];
  readonly shipping: Money;
  readonly maximumShipping: Money;
  /** The lines and the shipping, within the maximum. */
  readonly suggested: Money;
  /** What was captured and not given back. */
  readonly maximum: Money;
}

const lesser = (left: Money, right: Money): Money => (left.amount <= right.amount ? left : right);

/** What `units` more of the line's units carry of an amount of the whole line. */
function shareOf(whole: Money, { quantity, refundedQuantity }: RefundableLine, units: number) {
  const upTo = (count: number) => (BigInt(whole.amount) * BigInt(count)) / BigInt(quantity);
  return moneyOf(upTo(refundedQuantity + units) - upTo(refundedQuantity), whole.currency);
}

/** What was paid for something: the price less the discount, with the tax that is not in it. */
function paidFor(
  price: Money,
  { discount, tax }: { readonly discount: Money; readonly tax: Money },
  taxesIncluded: boolean,
): Money {
  const net = subtractMoney(price, discount);
  return taxesIncluded ? net : addMoney(net, tax);
}

export function calculateRefund(input: RefundInput): Result<RefundBreakdown, RefundError> {
  const { currency, taxesIncluded, shipping, shippingAmount } = input;
  const maximum = subtractMoney(input.captured, input.refunded);
  const lines: RefundLineBreakdown[] = [];
  for (const [index, { lineId, quantity }] of input.selected.entries()) {
    const line = input.lines.find(({ id }) => id === lineId);
    if (line === undefined) return err({ code: 'unknown_line', index });
    if (lines.some(({ id }) => id === lineId)) return err({ code: 'duplicate_line', index });
    const left = line.quantity - line.refundedQuantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > left) {
      return err({ code: 'invalid_quantity', index });
    }
    const subtotal = shareOf(line.subtotal, line, quantity);
    const discount = shareOf(line.discount, line, quantity);
    const tax = shareOf(line.tax, line, quantity);
    const total = paidFor(subtotal, { discount, tax }, taxesIncluded);
    lines.push({ id: lineId, quantity, subtotal, discount, tax, total });
  }
  const paidShipping =
    shipping === null ? money(0, currency) : paidFor(shipping.amount, shipping, taxesIncluded);
  const maximumShipping = lesser(subtractMoney(paidShipping, input.refundedShipping), maximum);
  if (shippingAmount.amount < 0 || shippingAmount.amount > maximumShipping.amount) {
    return err({ code: 'invalid_shipping_amount' });
  }
  const whole = sumMoney(currency, [...lines.map(({ total }) => total), shippingAmount]);
  return ok({
    lines,
    shipping: shippingAmount,
    maximumShipping,
    suggested: lesser(whole, maximum),
    maximum,
  });
}
