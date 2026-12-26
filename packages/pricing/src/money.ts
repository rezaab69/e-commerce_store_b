// Arithmetic on `Money` (ADR-011, commerce flows §2.2). This package is the only place amounts are
// computed: the shared lint rule refuses arithmetic on amount fields everywhere else. Every
// operation is exact, on integers; a result past the largest exact integer is refused, never
// rounded. Mixing currencies is a defect and throws.
import { type CurrencyCode, currencyExponent, type Money, money } from '@sb/core';

import { allocateUnits, roundHalfUp } from './units.ts';

function sameCurrency(left: Money, right: Money): void {
  if (left.currency !== right.currency) {
    throw new RangeError(`Cannot combine ${left.currency} and ${right.currency}`);
  }
}

/** An exact integer as money; throws a `RangeError` past `Number.MAX_SAFE_INTEGER`. */
export function moneyOf(amount: bigint, currency: CurrencyCode): Money {
  if (amount > BigInt(Number.MAX_SAFE_INTEGER) || amount < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError(`The amount ${String(amount)} ${currency} is out of range`);
  }
  return money(Number(amount), currency);
}

export function addMoney(left: Money, right: Money): Money {
  sameCurrency(left, right);
  return moneyOf(BigInt(left.amount) + BigInt(right.amount), left.currency);
}

export function subtractMoney(left: Money, right: Money): Money {
  sameCurrency(left, right);
  return moneyOf(BigInt(left.amount) - BigInt(right.amount), left.currency);
}

/** The same amount the other way: credit that is used, or a deduction as an invoice prints it. */
export function negateMoney(value: Money): Money {
  return subtractMoney(money(0, value.currency), value);
}

/** The sum of amounts in `currency`; zero for none. */
export function sumMoney(currency: CurrencyCode, amounts: readonly Money[]): Money {
  let total = 0n;
  for (const amount of amounts) {
    sameCurrency(amount, money(0, currency));
    total += BigInt(amount.amount);
  }
  return moneyOf(total, currency);
}

/** The amount times a whole factor, such as a line's quantity. */
export function multiplyMoney(value: Money, factor: number): Money {
  if (!Number.isSafeInteger(factor)) throw new RangeError(`Not a whole factor: ${String(factor)}`);
  return moneyOf(BigInt(value.amount) * BigInt(factor), value.currency);
}

/** The amount shared evenly among `count`, rounded half up; `null` when there is nobody. */
export function averageMoney(total: Money, count: number): Money | null {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new RangeError(`Not a number of things: ${String(count)}`);
  }
  if (count === 0) return null;
  return moneyOf(roundHalfUp(BigInt(total.amount), BigInt(count)), total.currency);
}

/**
 * Splits `total` across `weights` by the largest-remainder method (commerce flows §2.2): each
 * share is the floor of its exact share, and the units left over go one each to the shares with
 * the largest remainders, the earlier first on a tie. The shares always sum to `total`, and each is
 * within one unit of its exact share; a weight of zero gets nothing.
 *
 * @throws {RangeError} for a negative total, a weight that is not a non-negative whole number, or
 *   a total above zero with no weight to carry it.
 */
export function allocateMoney(total: Money, weights: readonly number[]): Money[] {
  if (weights.some((weight) => !Number.isSafeInteger(weight))) {
    throw new RangeError('Every weight must be a non-negative whole number');
  }
  return allocateUnits(BigInt(total.amount), weights.map(BigInt)).map((share) =>
    moneyOf(share, total.currency),
  );
}

/**
 * An amount in whole units of its currency, for a payment provider that takes no minor units, such
 * as rials; `null` when it has a fraction of one, which such a provider cannot charge.
 */
export function wholeUnitsOf({ amount, currency }: Money): number | null {
  const scale = 10n ** BigInt(currencyExponent(currency));
  const units = BigInt(amount);
  return units % scale === 0n ? Number(units / scale) : null;
}
