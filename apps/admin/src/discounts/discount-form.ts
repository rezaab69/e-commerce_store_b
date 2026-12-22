// The values of the discount form, in the store's currency and time zone and the admin's language,
// and what the API is sent for them (DSC-001, DSC-002). Amounts, percentages and dates are read by
// `@sb/i18n` as text; the contract checks the rest.
import { createDiscount } from '@sb/contracts';
import type { CurrencyCode } from '@sb/core';
import {
  amountInputOf,
  dateTimeInputOf,
  decimalInputOf,
  parseAmountInput,
  parseDateTimeInput,
  parseDecimalInput,
} from '@sb/i18n';
import type { z } from 'zod';

import type { Discount } from '../api.ts';

type DiscountBody = z.output<typeof createDiscount.body>;

export interface DiscountConventions {
  readonly locale: string;
  readonly currency: CurrencyCode;
  readonly timeZone: string;
}

/** A product or a collection the discount names; without a title once it is deleted. */
export interface DiscountTargetItem {
  readonly id: string;
  readonly title: string | null;
}

export interface DiscountValues {
  readonly code: string;
  readonly title: string;
  readonly enabled: boolean;
  readonly kind: Discount['value']['kind'];
  readonly percent: string;
  readonly amount: string;
  readonly scope: Discount['target']['type'];
  /** Both lists are kept while the merchant changes their mind; `scope` says which is sent. */
  readonly products: readonly DiscountTargetItem[];
  readonly collections: readonly DiscountTargetItem[];
  readonly minSubtotal: string;
  readonly minQuantity: string;
  readonly usageLimit: string;
  readonly usageLimitPerCustomer: string;
  /** As a `datetime-local` field holds them, in the store's time zone. */
  readonly startsAt: string;
  readonly endsAt: string;
}

const PERCENT_DECIMALS = 2;

/** Basis points as a decimal percentage: `1250` is `12.5`. */
export function percentOf(basisPoints: number): `${number}` {
  const digits = String(basisPoints).padStart(PERCENT_DECIMALS + 1, '0');
  // Verified boundary: digits with one point.
  return `${digits.slice(0, -PERCENT_DECIMALS)}.${digits.slice(-PERCENT_DECIMALS)}` as `${number}`;
}

function basisPointsOf(text: string, locale: string): number | null {
  const decimal = parseDecimalInput(text, locale, PERCENT_DECIMALS);
  if (decimal === null) return null;
  const [whole = '', fraction = ''] = decimal.split('.');
  return Number(`${whole}${fraction.padEnd(PERCENT_DECIMALS, '0')}`);
}

export function discountValues(
  discount: Discount | null,
  { locale, currency, timeZone }: DiscountConventions,
): DiscountValues {
  const amount = (price: { readonly amount: number } | null) =>
    price === null ? '' : amountInputOf(price.amount, currency, locale);
  const count = (value: number | null) =>
    value === null ? '' : decimalInputOf(`${value}`, locale);
  const date = (value: string | null) =>
    value === null ? '' : dateTimeInputOf(new Date(value), timeZone);
  const value = discount?.value;
  const target = discount?.target;
  return {
    code: discount?.code ?? '',
    title: discount?.title ?? '',
    enabled: discount?.enabled ?? true,
    kind: value?.kind ?? 'percentage',
    percent:
      value?.kind === 'percentage'
        ? decimalInputOf(percentOf(value.percentageBps), locale, PERCENT_DECIMALS)
        : '',
    amount: value?.kind === 'fixed_amount' ? amount(value.amount) : '',
    scope: target?.type ?? 'order',
    products: target?.type === 'products' ? target.items : [],
    collections: target?.type === 'collections' ? target.items : [],
    minSubtotal: amount(discount?.minSubtotal ?? null),
    minQuantity: count(discount?.minQuantity ?? null),
    usageLimit: count(discount?.usageLimit ?? null),
    usageLimitPerCustomer: count(discount?.usageLimitPerCustomer ?? null),
    startsAt: date(discount?.startsAt ?? null),
    endsAt: date(discount?.endsAt ?? null),
  };
}

interface DiscountIssue {
  readonly path: keyof DiscountValues;
  readonly code: string;
}

const isBlank = (text: string) => text.trim() === '';

/** The request of the form, or what is wrong with its fields. */
export function discountBody(
  values: DiscountValues,
  { locale, currency, timeZone }: DiscountConventions,
  /** The discount the form edits: a date whose text did not change keeps its seconds. */
  before: Discount | null,
):
  | { readonly ok: true; readonly body: DiscountBody }
  | { readonly ok: false; readonly issues: readonly DiscountIssue[] } {
  const issues: DiscountIssue[] = [];
  const refuse = (path: keyof DiscountValues, code: string) => {
    issues.push({ path, code });
    return null;
  };
  const amount = (path: 'amount' | 'minSubtotal') => {
    const parsed = parseAmountInput(values[path], currency, locale);
    return parsed === null || parsed === 0 ? refuse(path, 'invalid_amount') : { amount: parsed };
  };
  const count = (path: 'minQuantity' | 'usageLimit' | 'usageLimitPerCustomer') => {
    if (isBlank(values[path])) return null;
    const parsed = parseDecimalInput(values[path], locale, 0);
    return parsed === null || Number(parsed) === 0
      ? refuse(path, 'invalid_number')
      : Number(parsed);
  };
  const date = (path: 'startsAt' | 'endsAt') => {
    if (isBlank(values[path])) return null;
    const kept = before?.[path] ?? null;
    if (kept !== null && dateTimeInputOf(new Date(kept), timeZone) === values[path]) return kept;
    return (
      parseDateTimeInput(values[path], timeZone)?.toISOString() ?? refuse(path, 'invalid_date')
    );
  };
  const value = () => {
    if (values.kind === 'free_shipping') return { kind: values.kind };
    if (values.kind === 'fixed_amount') return { kind: values.kind, amount: amount('amount') };
    const percentageBps = basisPointsOf(values.percent, locale);
    if (percentageBps === null || percentageBps < 1 || percentageBps > 10_000) {
      refuse('percent', 'invalid_percent');
    }
    return { kind: values.kind, percentageBps };
  };
  const scope = values.kind === 'free_shipping' ? 'order' : values.scope;
  const startsAt = date('startsAt');
  const request = {
    code: values.code,
    title: values.title,
    enabled: values.enabled,
    value: value(),
    target:
      scope === 'order' ? { type: scope } : { type: scope, ids: values[scope].map(({ id }) => id) },
    minSubtotal: isBlank(values.minSubtotal) ? null : amount('minSubtotal'),
    minQuantity: count('minQuantity'),
    usageLimit: count('usageLimit'),
    usageLimitPerCustomer: count('usageLimitPerCustomer'),
    ...(startsAt === null ? {} : { startsAt }),
    endsAt: date('endsAt'),
  };
  const parsed = createDiscount.body.safeParse(request);
  for (const { path, code } of parsed.error?.issues ?? []) {
    const field = discountFieldOf(path.join('.'), values);
    if (field !== null && !issues.some((issue) => issue.path === field)) refuse(field, code);
  }
  if (!parsed.success || issues.length > 0) return { ok: false, issues };
  const { startsAt: start, endsAt: end } = parsed.data;
  if (start !== undefined && end !== null && Date.parse(end) <= Date.parse(start)) {
    return { ok: false, issues: [{ path: 'endsAt', code: 'invalid_range' }] };
  }
  return { ok: true, body: parsed.data };
}

const SAME_NAME = [
  'code',
  'title',
  'enabled',
  'minSubtotal',
  'minQuantity',
  'usageLimit',
  'usageLimitPerCustomer',
  'startsAt',
  'endsAt',
] as const satisfies readonly (keyof DiscountValues)[];

/** The form's field that holds what the API calls `path`, such as `target.ids[2]`. */
export function discountFieldOf(
  path: string,
  { kind, scope }: Pick<DiscountValues, 'kind' | 'scope'>,
): keyof DiscountValues | null {
  const [root] = path.split(/[.[]/u);
  if (root === 'target') return scope === 'order' ? 'scope' : scope;
  if (root === 'value') return kind === 'fixed_amount' ? 'amount' : 'percent';
  return SAME_NAME.find((name) => name === root) ?? null;
}
