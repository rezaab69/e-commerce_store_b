// The values of the form of a pickup place or of an area of local delivery, in the store's
// conventions, and what the API is sent for them (FUL-004).
import { createDeliveryOption } from '@sb/contracts';
import type { CurrencyCode } from '@sb/core';
import { regionOptions } from '@sb/core/addresses';
import { groupedAmountInputOf, parseAmountInput } from '@sb/i18n';
import type { z } from 'zod';

import type { Answer } from '../api.ts';

export type DeliveryOption = Answer<'createDeliveryOption'>;
export type DeliveryKind = DeliveryOption['kind'];
type OptionBody = z.output<typeof createDeliveryOption.body>;

export interface OptionValues {
  readonly name: string;
  readonly price: string;
  readonly instructions: string;
  readonly countryCode: string;
  /** A select has no empty choice: `ANY_REGION` is the whole country. */
  readonly regionCode: string;
  /** One in a line. */
  readonly cities: string;
  readonly postalPrefixes: string;
  readonly minOrderAmount: string;
  readonly isActive: boolean;
}

/** It has a character no region's code has. */
export const ANY_REGION = '(any)';

export const OPTION_FIELDS = [
  'name',
  'price',
  'instructions',
  'countryCode',
  'regionCode',
  'cities',
  'postalPrefixes',
  'minOrderAmount',
  'isActive',
] as const satisfies readonly (keyof OptionValues)[];

export interface MoneyConventions {
  readonly currency: CurrencyCode;
  readonly locale: string;
}

export function optionValues(
  option: DeliveryOption | null,
  country: string,
  { currency, locale }: MoneyConventions,
): OptionValues {
  return {
    name: option?.name ?? '',
    price: option === null ? '' : groupedAmountInputOf(option.price.amount, currency, locale),
    instructions: option?.instructions ?? '',
    countryCode: option?.countryCode === '' ? country : (option?.countryCode ?? country),
    regionCode: (option?.regionCode ?? '') === '' ? ANY_REGION : (option?.regionCode ?? ''),
    cities: option?.cities.join('\n') ?? '',
    postalPrefixes: option?.postalPrefixes.join('\n') ?? '',
    minOrderAmount:
      (option?.minOrderAmount ?? 0) === 0
        ? ''
        : groupedAmountInputOf(option?.minOrderAmount ?? 0, currency, locale),
    isActive: option?.isActive ?? true,
  };
}

/** What is written one in a line, or between commas as people list towns. */
const listed = (text: string): string[] => [
  ...new Set(
    text
      .split(/[\n,،]/u)
      .map((part) => part.trim())
      .filter((part) => part !== ''),
  ),
];

interface OptionIssue {
  readonly path: keyof OptionValues;
  readonly code: string;
}

/** The request of the form, or what is wrong with its fields. */
export function optionBody(
  kind: DeliveryKind,
  values: OptionValues,
  { currency, locale }: MoneyConventions,
):
  | { readonly ok: true; readonly body: OptionBody }
  | { readonly ok: false; readonly issues: readonly OptionIssue[] } {
  const issues: OptionIssue[] = [];
  const amountOf = (path: 'price' | 'minOrderAmount', ifEmpty: 0 | null): number => {
    const typed = values[path].trim();
    if (typed === '') {
      if (ifEmpty === null) issues.push({ path, code: 'required' });
      return 0;
    }
    const amount = parseAmountInput(typed, currency, locale);
    if (amount === null) issues.push({ path, code: 'invalid_amount' });
    return amount ?? 0;
  };
  const local = kind === 'local_delivery';
  // A region left from another country is none of this one's.
  const region = regionOptions(values.countryCode, locale).some(
    ({ value }) => value === values.regionCode,
  )
    ? values.regionCode
    : '';
  const parsed = createDeliveryOption.body.safeParse({
    kind,
    name: values.name,
    price: { amount: amountOf('price', null) },
    instructions: values.instructions,
    countryCode: local ? values.countryCode : '',
    regionCode: local ? region : '',
    cities: local ? listed(values.cities) : [],
    postalPrefixes: local ? listed(values.postalPrefixes) : [],
    minOrderAmount: amountOf('minOrderAmount', 0),
    isActive: values.isActive,
  });
  for (const { path, code } of parsed.error?.issues ?? []) {
    const field = OPTION_FIELDS.find((name) => name === path[0]);
    if (field !== undefined) issues.push({ path: field, code });
  }
  if (local && values.countryCode === '') issues.push({ path: 'countryCode', code: 'required' });
  return parsed.success && issues.length === 0
    ? { ok: true, body: parsed.data }
    : { ok: false, issues };
}
