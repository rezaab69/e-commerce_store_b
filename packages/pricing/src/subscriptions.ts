// What a merchant pays the platform (ADR-025; BIL-003, BIL-004): the rest of a period, a change of
// plan within it, and an invoice with its tax and credit. Every rounding is in the merchant's
// favour, and to what a gateway can take: rials have two minor digits, which no bank page takes.
import { type CurrencyCode, currencyExponent, type Money, zeroMoney } from '@sb/core';

import { moneyOf, subtractMoney } from './money.ts';
import { MILLION, type TaxRate } from './rates.ts';

/** Currencies whose minor units exist on paper only. */
const WHOLE_UNITS_ONLY: ReadonlySet<CurrencyCode> = new Set(['IRR']);

export interface BillingPeriod {
  readonly start: Date;
  readonly end: Date;
}

function stepOf(currency: CurrencyCode): bigint {
  return WHOLE_UNITS_ONLY.has(currency) ? 10n ** BigInt(currencyExponent(currency)) : 1n;
}

function floorTo(numerator: bigint, denominator: bigint, step: bigint): bigint {
  return (numerator / (denominator * step)) * step;
}

function ceilTo(numerator: bigint, denominator: bigint, step: bigint): bigint {
  const unit = denominator * step;
  return ((numerator + unit - 1n) / unit) * step;
}

/** The part of the period after `now`, as a fraction; none before a period without a length. */
function rest({ start, end }: BillingPeriod, now: Date): { left: bigint; whole: bigint } {
  const whole = BigInt(end.getTime()) - BigInt(start.getTime());
  if (whole <= 0n) throw new RangeError('A period ends after it starts');
  const left = BigInt(end.getTime()) - BigInt(now.getTime());
  return { left: left < 0n ? 0n : left > whole ? whole : left, whole };
}

function checkPrices(...prices: readonly Money[]): void {
  if (prices.some(({ amount }) => amount < 0)) throw new RangeError('A price is not negative');
}

/** What the rest of a paid period is worth, rounded up. */
export function unusedPart(price: Money, period: BillingPeriod, now: Date): Money {
  checkPrices(price);
  const { left, whole } = rest(period, now);
  const worth = ceilTo(BigInt(price.amount) * left, whole, stepOf(price.currency));
  return moneyOf(worth > BigInt(price.amount) ? BigInt(price.amount) : worth, price.currency);
}

/**
 * To a dearer plan within the period, at the same interval: the difference for the rest of it,
 * rounded down. Nothing for a plan that is not dearer, which starts with the next period.
 */
export function upgradeCharge(
  current: Money,
  next: Money,
  period: BillingPeriod,
  now: Date,
): Money {
  checkPrices(current, next);
  const difference = subtractMoney(next, current);
  if (difference.amount <= 0) return zeroMoney(next.currency);
  const { left, whole } = rest(period, now);
  return moneyOf(
    floorTo(BigInt(difference.amount) * left, whole, stepOf(next.currency)),
    next.currency,
  );
}

/**
 * To another interval now: the whole new period, less what is left of the one that was paid. What
 * the new period does not use up becomes credit.
 */
export function newPeriodCharge(
  current: Money,
  next: Money,
  period: BillingPeriod,
  now: Date,
): { readonly charge: Money; readonly credit: Money } {
  checkPrices(next);
  const difference = subtractMoney(next, unusedPart(current, period, now));
  const zero = zeroMoney(next.currency);
  return difference.amount >= 0
    ? { charge: difference, credit: zero }
    : { charge: zero, credit: subtractMoney(zero, difference) };
}

export interface InvoiceAmounts {
  /** Before tax. */
  readonly subtotal: Money;
  readonly tax: Money;
  readonly total: Money;
  /** Of the credit, what this invoice uses. */
  readonly credit: Money;
  /** What is left to pay. */
  readonly due: Money;
}

/** An invoice of `subtotal`: tax on top, rounded down, then as much of the credit as it takes. */
export function invoiceAmounts(
  subtotal: Money,
  taxRate: TaxRate | null,
  creditBalance: Money,
): InvoiceAmounts {
  checkPrices(subtotal, creditBalance);
  // Adding nothing, only to refuse credit in another currency.
  subtractMoney(subtotal, creditBalance);
  const { currency } = subtotal;
  const step = stepOf(currency);
  const tax =
    taxRate === null
      ? 0n
      : floorTo(BigInt(subtotal.amount) * BigInt(taxRate.millionths), MILLION, step);
  const total = BigInt(subtotal.amount) + tax;
  const usable = floorTo(BigInt(creditBalance.amount), 1n, step);
  const credit = usable < total ? usable : total;
  return {
    subtotal,
    tax: moneyOf(tax, currency),
    total: moneyOf(total, currency),
    credit: moneyOf(credit, currency),
    due: moneyOf(total - credit, currency),
  };
}
