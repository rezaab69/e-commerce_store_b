import type { Brand } from './brand.ts';
import { type CurrencyCode, isCurrencyCode } from './currency.ts';
import { err, ok, type Result } from './result.ts';

/**
 * An exact amount of money: a safe integer number of minor units of a currency, such as cents
 * (ADR-011). Amounts may be negative where a domain allows it; contracts restrict them where it
 * does not. Arithmetic, allocation and formatting belong to `packages/pricing` and the shared
 * formatters, never to ad-hoc code.
 */
export type Money = Brand<{ readonly amount: number; readonly currency: CurrencyCode }, 'Money'>;

export type MoneyError = 'invalid_amount' | 'unknown_currency';

/** Money from values the caller guarantees are valid; throws a `RangeError` otherwise. */
export function money(amount: number, currency: CurrencyCode): Money {
  const parsed = parseMoney(amount, currency);
  if (!parsed.ok) {
    throw new RangeError(`Invalid money (${parsed.error}): ${amount} ${currency}`);
  }
  return parsed.value;
}

/** Validates untrusted input, such as an API payload or a database row. */
export function parseMoney(amount: unknown, currency: unknown): Result<Money, MoneyError> {
  if (typeof currency !== 'string' || !isCurrencyCode(currency)) {
    return err('unknown_currency');
  }
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) {
    return err('invalid_amount');
  }
  // Both parts are validated above; this is the only place a Money value is assembled.
  return ok(Object.freeze({ amount: amount === 0 ? 0 : amount, currency }) as Money);
}

export function zeroMoney(currency: CurrencyCode): Money {
  return money(0, currency);
}

export function moneyEquals(left: Money, right: Money): boolean {
  return left.amount === right.amount && left.currency === right.currency;
}
