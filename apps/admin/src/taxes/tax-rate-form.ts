// The values of a tax rate's form and what the API is sent for them (TAX-002). People write a
// percentage; the API keeps a decimal fraction. Both are moved between as text, so no digit is lost.
import { createTaxRate } from '@sb/contracts';
import { addressFormat } from '@sb/core/addresses';
import { decimalInputOf, parseDecimalInput } from '@sb/i18n';
import type { z } from 'zod';

import type { Answer } from '../api.ts';

export type TaxRate = Answer<'createTaxRate'>;
type TaxRateBody = z.output<typeof createTaxRate.body>;

/** The select's value for the whole country: an option cannot be empty. */
export const WHOLE_COUNTRY = '*';

export interface TaxRateValues {
  readonly countryCode: string;
  /** `WHOLE_COUNTRY`, or a region's code. */
  readonly regionCode: string;
  readonly name: string;
  readonly percent: string;
}

/** The decimals of a percentage: the API's six, less the two that make a fraction of it. */
const PERCENT_DECIMALS = 4;

/** `0.0725` → `7.25`. */
export function percentOf(rate: string): `${number}` {
  const [whole = '0', fraction = ''] = rate.split('.');
  const digits = fraction.padEnd(2, '0');
  const integer = `${whole}${digits.slice(0, 2)}`.replace(/^0+(?=\d)/, '');
  const rest = digits.slice(2);
  // Verified boundary: digits, then at most one point and digits.
  return (rest === '' ? integer : `${integer}.${rest}`) as `${number}`;
}

/** `7.25` → `0.0725`. */
function fractionOf(percent: string): string {
  const [whole = '0', fraction = ''] = percent.split('.');
  const digits = whole.padStart(3, '0');
  const integer = digits.slice(0, -2).replace(/^0+(?=\d)/, '');
  const rest = `${digits.slice(-2)}${fraction}`.replace(/0{1,6}$/, '');
  return rest === '' ? integer : `${integer}.${rest}`;
}

export function percentText(rate: string, locale: string): string {
  return decimalInputOf(percentOf(rate), locale, PERCENT_DECIMALS);
}

export function taxRateValues(
  rate: TaxRate | null,
  countryCode: string,
  locale: string,
): TaxRateValues {
  return {
    countryCode: rate?.countryCode ?? countryCode,
    regionCode: rate === null || rate.regionCode === '' ? WHOLE_COUNTRY : rate.regionCode,
    name: rate?.name ?? '',
    percent: rate === null ? '' : percentText(rate.rate, locale),
  };
}

/** The request of the form, or what is wrong with its fields. */
export function taxRateBody(
  values: TaxRateValues,
  locale: string,
):
  | { readonly ok: true; readonly body: TaxRateBody }
  | {
      readonly ok: false;
      readonly issues: readonly { readonly path: keyof TaxRateValues; readonly code: string }[];
    } {
  const percent = parseDecimalInput(values.percent, locale, PERCENT_DECIMALS);
  const { regions } = addressFormat(values.countryCode);
  const parsed = createTaxRate.body.safeParse({
    countryCode: values.countryCode,
    // The region of a country chosen before is none of this one's.
    regionCode: regions.some(({ code }) => code === values.regionCode) ? values.regionCode : '',
    name: values.name,
    rate: percent === null ? '' : fractionOf(percent),
  });
  if (parsed.success) return { ok: true, body: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map(({ path: [field], code }) => ({
      path: taxFieldOf(String(field)),
      code,
    })),
  };
}

/** The form's field for what the API calls `path`. */
export function taxFieldOf(path: string): keyof TaxRateValues {
  if (path === 'rate') return 'percent';
  return path === 'countryCode' || path === 'regionCode' ? path : 'name';
}
