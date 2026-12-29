// Amounts are whole numbers in the smallest unit of their currency.
import type { Money } from '@sb/sdk/storefront';

/** Where ISO 4217, which the API follows, has other decimals than browsers show. */
const DIGITS: Readonly<Record<string, number>> = {
  ...Object.fromEntries(
    'AFN ALL COP HUF IDR IRR KPW LAK LBP MGA MMK PKR SOS SYP YER'
      .split(' ')
      .map((currency) => [currency, 2]),
  ),
  IQD: 3,
};

export const digitsOf = (currency: string): number =>
  DIGITS[currency] ??
  new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits ??
  2;

export function formatMoney({ amount, currency }: Money, locale: string): string {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const digits = digitsOf(currency);
  const text = String(amount)
    .replace('-', '')
    .padStart(digits + 1, '0');
  const whole = text.slice(0, text.length - digits);
  const sign = amount < 0 ? '-' : '';
  // A decimal as text, which `format` reads without rounding it.
  return format.format(
    `${sign}${whole}.${text.slice(text.length - digits)}0` as Intl.StringNumericLiteral,
  );
}
