// The values of the discount form, in the store's currency and time zone and the admin's language,
// and what the API is sent for them (DSC-001 to DSC-005). Amounts, percentages and dates are read by
// `@sb/i18n` as text; the contract checks the rest.
import { createDiscount, DISCOUNT_CLASSES } from '@sb/contracts';
import type { CurrencyCode } from '@sb/core';
import {
  groupedAmountInputOf,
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

/** A product, collection, segment or customer the discount names; without a title once it is deleted. */
export interface DiscountTargetItem {
  readonly id: string;
  readonly title: string | null;
}

type Scope = Discount['target']['type'];

export interface DiscountValues {
  /** Whether shoppers enter its code, or one of many (DSC-007), or it applies by itself (DSC-003). */
  readonly method: 'code' | 'unique_codes' | 'automatic';
  readonly code: string;
  readonly title: string;
  readonly enabled: boolean;
  /** "Buy X, get Y" is a percentage with an offer beside it. */
  readonly kind: Discount['value']['kind'] | 'buy_x_get_y';
  /** Of a percentage, and of each unit got. */
  readonly percent: string;
  readonly amount: string;
  /** What it applies to; what counts as bought, for "buy X, get Y". */
  readonly scope: Scope;
  /** Both lists are kept while the merchant changes their mind; `scope` says which is sent. */
  readonly products: readonly DiscountTargetItem[];
  readonly collections: readonly DiscountTargetItem[];
  readonly buyQuantity: string;
  readonly getQuantity: string;
  readonly getScope: Scope;
  readonly getProducts: readonly DiscountTargetItem[];
  readonly getCollections: readonly DiscountTargetItem[];
  readonly maxUsesPerOrder: string;
  readonly audience: Discount['eligibility']['type'];
  readonly segments: readonly DiscountTargetItem[];
  readonly customers: readonly DiscountTargetItem[];
  readonly priority: string;
  readonly combinesWithProduct: boolean;
  readonly combinesWithOrder: boolean;
  readonly combinesWithShipping: boolean;
  readonly minSubtotal: string;
  readonly minQuantity: string;
  readonly usageLimit: string;
  readonly usageLimitPerCustomer: string;
  /** As a `datetime-local` field holds them, in the store's time zone. */
  readonly startsAt: string;
  readonly endsAt: string;
}

/** The field that says whether it combines with each class. */
export const COMBINES = {
  product: 'combinesWithProduct',
  order: 'combinesWithOrder',
  shipping: 'combinesWithShipping',
} as const satisfies Record<(typeof DISCOUNT_CLASSES)[number], keyof DiscountValues>;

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
    price === null ? '' : groupedAmountInputOf(price.amount, currency, locale);
  const count = (value: number | null) =>
    value === null ? '' : decimalInputOf(`${value}`, locale);
  const date = (value: string | null) =>
    value === null ? '' : dateTimeInputOf(new Date(value), timeZone);
  const value = discount?.value;
  const target = discount?.target;
  const offer = discount?.buyXGetY ?? null;
  const eligibility = discount?.eligibility;
  const combines = (kind: (typeof DISCOUNT_CLASSES)[number]) =>
    discount?.combinesWith.includes(kind) ?? false;
  return {
    method:
      discount?.uniqueCodes === true
        ? 'unique_codes'
        : discount?.automatic === true
          ? 'automatic'
          : 'code',
    code: discount?.code ?? '',
    title: discount?.title ?? '',
    enabled: discount?.enabled ?? true,
    kind: offer === null ? (value?.kind ?? 'percentage') : 'buy_x_get_y',
    percent:
      value?.kind === 'percentage'
        ? decimalInputOf(percentOf(value.percentageBps), locale, PERCENT_DECIMALS)
        : '',
    amount: value?.kind === 'fixed_amount' ? amount(value.amount) : '',
    scope: target?.type ?? 'order',
    products: target?.type === 'products' ? target.items : [],
    collections: target?.type === 'collections' ? target.items : [],
    buyQuantity: count(offer?.buyQuantity ?? null),
    getQuantity: count(offer?.getQuantity ?? null),
    getScope: offer?.get.type ?? 'order',
    getProducts: offer?.get.type === 'products' ? offer.get.items : [],
    getCollections: offer?.get.type === 'collections' ? offer.get.items : [],
    maxUsesPerOrder: count(offer?.maxUsesPerOrder ?? null),
    audience: eligibility?.type ?? 'everyone',
    segments: eligibility?.type === 'segments' ? eligibility.items : [],
    customers: eligibility?.type === 'customers' ? eligibility.items : [],
    priority: count(discount?.priority ?? 0),
    combinesWithProduct: combines('product'),
    combinesWithOrder: combines('order'),
    combinesWithShipping: combines('shipping'),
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
  const quantity = (path: 'buyQuantity' | 'getQuantity') =>
    isBlank(values[path]) ? refuse(path, 'required') : count(path);
  const count = (
    path:
      | 'buyQuantity'
      | 'getQuantity'
      | 'maxUsesPerOrder'
      | 'minQuantity'
      | 'usageLimit'
      | 'usageLimitPerCustomer',
  ) => {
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
    return { kind: 'percentage' as const, percentageBps };
  };
  const offer = () => ({
    buyQuantity: quantity('buyQuantity'),
    getQuantity: quantity('getQuantity'),
    get:
      values.getScope === 'order'
        ? { type: values.getScope }
        : { type: values.getScope, ids: values[GETS[values.getScope]].map(({ id }) => id) },
    maxUsesPerOrder: count('maxUsesPerOrder'),
  });
  const scope = values.kind === 'free_shipping' ? 'order' : values.scope;
  const startsAt = date('startsAt');
  const isAutomatic = values.method === 'automatic';
  // The contract takes a discount without a code for an automatic one; here one was asked for.
  const hasCode = values.method === 'code';
  if (hasCode && isBlank(values.code)) refuse('code', 'too_small');
  if (!hasCode && isBlank(values.title)) refuse('title', 'required');
  const priority = isBlank(values.priority) ? '0' : parseDecimalInput(values.priority, locale, 0);
  if (priority === null) refuse('priority', 'invalid_number');
  const request = {
    code: hasCode ? values.code : '',
    // Said once, when it is made.
    ...(before === null ? { uniqueCodes: values.method === 'unique_codes' } : {}),
    title: values.title,
    enabled: values.enabled,
    value: value(),
    buyXGetY: values.kind === 'buy_x_get_y' ? offer() : null,
    target:
      scope === 'order' ? { type: scope } : { type: scope, ids: values[scope].map(({ id }) => id) },
    minSubtotal: isBlank(values.minSubtotal) ? null : amount('minSubtotal'),
    minQuantity: count('minQuantity'),
    usageLimit: count('usageLimit'),
    usageLimitPerCustomer: count('usageLimitPerCustomer'),
    eligibility:
      values.audience === 'everyone'
        ? { type: values.audience }
        : { type: values.audience, ids: values[values.audience].map(({ id }) => id) },
    // Only automatic discounts are tried in an order.
    priority: isAutomatic ? Number(priority ?? 0) : 0,
    combinesWith: DISCOUNT_CLASSES.filter((kind) => values[COMBINES[kind]]),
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

/** The field with what is got, by its scope. */
const GETS = { products: 'getProducts', collections: 'getCollections' } as const;

const SAME_NAME = [
  'code',
  'title',
  'enabled',
  'minSubtotal',
  'minQuantity',
  'usageLimit',
  'usageLimitPerCustomer',
  'priority',
  'startsAt',
  'endsAt',
] as const satisfies readonly (keyof DiscountValues)[];

const OF_OFFER = ['buyQuantity', 'getQuantity', 'maxUsesPerOrder'] as const;

/** The form's field that holds what the API calls `path`, such as `target.ids[2]`. */
export function discountFieldOf(
  path: string,
  {
    kind,
    scope,
    getScope,
    audience,
  }: Pick<DiscountValues, 'audience' | 'getScope' | 'kind' | 'scope'>,
): keyof DiscountValues | null {
  const [root, leaf] = path.split(/[.[]/u);
  if (root === 'target') return scope === 'order' ? 'scope' : scope;
  if (root === 'eligibility') return audience === 'everyone' ? 'audience' : audience;
  if (root === 'value') return kind === 'fixed_amount' ? 'amount' : 'percent';
  if (root === 'buyXGetY') {
    if (leaf === 'get') return getScope === 'order' ? 'getScope' : GETS[getScope];
    return OF_OFFER.find((name) => name === leaf) ?? 'percent';
  }
  return SAME_NAME.find((name) => name === root) ?? null;
}
