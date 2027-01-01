// The values of the segment form and what the API is sent for them (CUS-004). A condition on money is
// typed in the store's currency, and a location as a country and one of its regions.
import {
  SEGMENT_DAYS_MAX,
  type SEGMENT_FIELDS,
  type SEGMENT_MATCHES,
  SEGMENT_NAME_MAX_LENGTH,
  SegmentCondition,
} from '@sb/contracts';
import type { CurrencyCode } from '@sb/core';
import { groupedAmountInputOf, parseAmountInput } from '@sb/i18n';

import type { Segment } from '../api.ts';

export type Condition = Segment['conditions'][number];
export type SegmentField = (typeof SEGMENT_FIELDS)[number];
type Relation = Condition['relation'];

export interface ConditionValues {
  readonly field: SegmentField;
  readonly relation: Relation;
  readonly value: string;
  /** A country's region, `IR-23`; empty for the whole country. */
  readonly region: string;
}

export interface SegmentValues {
  readonly name: string;
  readonly match: (typeof SEGMENT_MATCHES)[number];
  readonly conditions: readonly ConditionValues[];
}

export interface MoneyConventions {
  readonly locale: string;
  readonly currency: CurrencyCode;
}

export const RELATIONS: Readonly<Record<SegmentField, readonly Relation[]>> = {
  totalSpent: ['at_least', 'at_most'],
  ordersCount: ['at_least', 'at_most', 'equals'],
  lastOrder: ['within_days', 'before_days'],
  joined: ['within_days', 'before_days'],
  location: ['is', 'is_not'],
  tag: ['has', 'has_not'],
  marketing: ['is'],
  account: ['is', 'is_not'],
};

/** A condition of `field` as it starts, so that changing the field leaves nothing that is wrong. */
export function freshCondition(field: SegmentField): ConditionValues {
  const value = { marketing: 'subscribed', account: 'registered' } as const;
  const [relation = 'is'] = RELATIONS[field];
  return {
    field,
    relation,
    value: field === 'marketing' || field === 'account' ? value[field] : '',
    region: '',
  };
}

export function segmentValues(
  segment: Segment | null,
  conventions: MoneyConventions,
): SegmentValues {
  return {
    name: segment?.name ?? '',
    match: segment?.match ?? 'all',
    conditions: segment?.conditions.map((condition) => conditionValues(condition, conventions)) ?? [
      freshCondition('ordersCount'),
    ],
  };
}

function conditionValues(
  { field, relation, value }: Condition,
  { currency, locale }: MoneyConventions,
): ConditionValues {
  if (field === 'location') {
    const [country = ''] = value.split('-');
    return { field, relation, value: country, region: country === value ? '' : value };
  }
  const text =
    field === 'totalSpent' ? groupedAmountInputOf(value, currency, locale) : String(value);
  return { field, relation, value: text, region: '' };
}

export interface SegmentIssue {
  readonly path: string;
  readonly code: 'required' | 'invalid_days' | 'invalid_amount' | 'invalid_quantity' | 'too_big';
}

const WHOLE = /^\d{1,7}$/;

function conditionOf(
  { field, relation, value: typed, region }: ConditionValues,
  { currency, locale }: MoneyConventions,
): Condition | SegmentIssue['code'] {
  const text = typed.trim();
  if (text === '') return 'required';
  let value: string | number = field === 'location' && region !== '' ? region : text;
  if (field === 'totalSpent') {
    const amount = parseAmountInput(text, currency, locale);
    if (amount === null) return 'invalid_amount';
    value = amount;
  } else if (field === 'ordersCount' || field === 'lastOrder' || field === 'joined') {
    const isDays = field !== 'ordersCount';
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- WHOLE is anchored, without nested repetition, at most 7 characters
    const number = WHOLE.test(text) ? Number(text) : -1;
    if (number < (isDays ? 1 : 0) || number > (isDays ? SEGMENT_DAYS_MAX : 1_000_000)) {
      return isDays ? 'invalid_days' : 'invalid_quantity';
    }
    value = number;
  }
  const parsed = SegmentCondition.safeParse({ field, relation, value });
  return parsed.success ? parsed.data : 'too_big';
}

/** The conditions the API takes, or the issues by the form's field. */
export function conditionsOf(
  values: readonly ConditionValues[],
  conventions: MoneyConventions,
):
  | { readonly ok: true; readonly conditions: Condition[] }
  | { readonly ok: false; readonly issues: SegmentIssue[] } {
  const issues: SegmentIssue[] = [];
  const conditions = values.flatMap((condition, index) => {
    const read = conditionOf(condition, conventions);
    if (typeof read !== 'string') return [read];
    issues.push({ path: `conditions.${String(index)}.value`, code: read });
    return [];
  });
  return issues.length === 0 ? { ok: true, conditions } : { ok: false, issues };
}

export interface SegmentBody {
  readonly name: string;
  readonly match: SegmentValues['match'];
  readonly conditions: Condition[];
}

export function segmentBody(
  values: SegmentValues,
  conventions: MoneyConventions,
):
  | { readonly ok: true; readonly body: SegmentBody }
  | { readonly ok: false; readonly issues: readonly SegmentIssue[] } {
  const name = values.name.trim();
  const read = conditionsOf(values.conditions, conventions);
  const issues: SegmentIssue[] = [
    ...(name === '' ? [{ path: 'name', code: 'required' as const }] : []),
    ...(name.length > SEGMENT_NAME_MAX_LENGTH ? [{ path: 'name', code: 'too_big' as const }] : []),
    ...(read.ok ? [] : read.issues),
  ];
  return issues.length === 0 && read.ok
    ? { ok: true, body: { name, match: values.match, conditions: read.conditions } }
    : { ok: false, issues };
}
