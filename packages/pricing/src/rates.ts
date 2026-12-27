// Rates as exact integers (commerce flows §2.2, §10). Tax rates arrive as the database keeps them,
// numeric(9,6) (data model §1), and become millionths; percentages that are configuration are
// basis points. Amounts times rates are computed on `bigint`, so no floating point touches money.
import { type Brand, err, ok, type Result } from '@sb/core';

/** A tax rate as an exact fraction: `millionths / 1,000,000`, so 20 % is 200,000. */
export type TaxRate = Brand<{ readonly millionths: number }, 'TaxRate'>;

export const MILLION = 1_000_000n;
export const BASIS_POINTS = 10_000n;

const NUMERIC_9_6 = /^(\d{1,3})(?:\.(\d{1,6}))?$/;

/** Reads a rate written as a decimal of at most three integer and six fractional digits. */
export function parseTaxRate(decimal: string): Result<TaxRate, 'invalid_rate'> {
  const match = NUMERIC_9_6.exec(decimal);
  if (match === null) return err('invalid_rate');
  const [, whole = '0', fraction = ''] = match;
  const millionths = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, '0'));
  return ok(Object.freeze({ millionths }) as TaxRate);
}

const PERCENT = /^(\d{1,2}|100)(?:\.(\d{1,4}))?$/;

/** Reads a percentage as people write it, such as `10` or `9.5`: at most 100, four decimals. */
export function parseTaxPercent(percent: string): Result<TaxRate, 'invalid_rate'> {
  const match = PERCENT.exec(percent);
  if (match === null) return err('invalid_rate');
  const [, whole = '0', fraction = ''] = match;
  const millionths = Number(whole) * 10_000 + Number(fraction.padEnd(4, '0'));
  return millionths > 1_000_000
    ? err('invalid_rate')
    : ok(Object.freeze({ millionths }) as TaxRate);
}

/** The rate as numeric(9,6) writes it: `0.200000`. */
export function taxRateDecimal({ millionths }: TaxRate): string {
  const digits = String(millionths).padStart(7, '0');
  return `${digits.slice(0, -6)}.${digits.slice(-6)}`;
}
