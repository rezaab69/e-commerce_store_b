// The values of a shipping rate's form, in the store's conventions, and what the API is sent for
// them (FUL-001).
import { createShippingRate } from '@sb/contracts';
import { groupedAmountInputOf, parseAmountInput } from '@sb/i18n';
import type { z } from 'zod';

import type { Answer } from '../api.ts';
import { gramsOf, type Units, weightTextOf } from '../catalog/product-form.ts';

export type ShippingZone = Answer<'getShippingZone'>;
export type ShippingRate = Answer<'createShippingRate'>;
type RateBody = z.output<typeof createShippingRate.body>;

export interface RateValues {
  readonly name: string;
  readonly kind: ShippingRate['kind'];
  readonly price: string;
  /** An order value or a weight, by `kind`; ignored on a flat rate. */
  readonly minValue: string;
  readonly maxValue: string;
  readonly deliveryEstimate: string;
  readonly isActive: boolean;
}

export const RATE_FIELDS = [
  'name',
  'kind',
  'price',
  'minValue',
  'maxValue',
  'deliveryEstimate',
  'isActive',
] as const satisfies readonly (keyof RateValues)[];

export function rateValues(rate: ShippingRate | null, conventions: Units): RateValues {
  const { currency, locale, weightUnit } = conventions;
  const bound = (value: number | null) => {
    if (value === null || rate === null) return '';
    return rate.kind === 'weight_based'
      ? weightTextOf(value, weightUnit, locale)
      : groupedAmountInputOf(value, currency, locale);
  };
  return {
    name: rate?.name ?? '',
    kind: rate?.kind ?? 'flat',
    price: rate === null ? '' : groupedAmountInputOf(rate.price.amount, currency, locale),
    // Zero is where every range starts: the field is easier to read without it.
    minValue: rate?.minValue === 0 ? '' : bound(rate?.minValue ?? null),
    maxValue: bound(rate?.maxValue ?? null),
    deliveryEstimate: rate?.deliveryEstimate ?? '',
    isActive: rate?.isActive ?? true,
  };
}

interface RateIssue {
  readonly path: keyof RateValues;
  readonly code: string;
}

/** The request of the form, or what is wrong with its fields. */
export function rateBody(
  values: RateValues,
  { currency, locale, weightUnit }: Units,
):
  | { readonly ok: true; readonly body: RateBody }
  | { readonly ok: false; readonly issues: readonly RateIssue[] } {
  const issues: RateIssue[] = [];
  const bound = (path: 'minValue' | 'maxValue'): number | null => {
    if (values.kind === 'flat' || values[path].trim() === '') return null;
    if (values.kind === 'weight_based') {
      const grams = gramsOf(values[path], weightUnit, locale);
      if (grams === undefined) issues.push({ path, code: 'invalid_weight' });
      return grams ?? null;
    }
    const amount = parseAmountInput(values[path], currency, locale);
    if (amount === null) issues.push({ path, code: 'invalid_amount' });
    return amount;
  };
  const amount = parseAmountInput(values.price, currency, locale);
  if (amount === null) {
    issues.push({
      path: 'price',
      code: values.price.trim() === '' ? 'required' : 'invalid_amount',
    });
  }
  const parsed = createShippingRate.body.safeParse({
    ...values,
    price: { amount: amount ?? 0 },
    minValue: bound('minValue'),
    maxValue: bound('maxValue'),
  });
  for (const { path, code } of parsed.error?.issues ?? []) {
    const field = RATE_FIELDS.find((name) => name === path[0]);
    if (field !== undefined) issues.push({ path: field, code });
  }
  if (!parsed.success || issues.length > 0) return { ok: false, issues };
  const { minValue, maxValue } = parsed.data;
  if (maxValue !== null && maxValue <= (minValue ?? 0)) {
    return { ok: false, issues: [{ path: 'maxValue', code: 'below_minimum' }] };
  }
  return { ok: true, body: parsed.data };
}
