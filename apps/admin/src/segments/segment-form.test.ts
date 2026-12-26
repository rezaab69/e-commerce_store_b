import { describe, expect, it } from 'vitest';

import type { Segment } from '../api.ts';
import {
  type Condition,
  conditionsOf,
  freshCondition,
  RELATIONS,
  segmentBody,
  segmentValues,
} from './segment-form.ts';

const EURO = { locale: 'en', currency: 'EUR' } as const;
const CONDITIONS: Condition[] = [
  { field: 'totalSpent', relation: 'at_least', value: 12_550 },
  { field: 'ordersCount', relation: 'equals', value: 0 },
  { field: 'lastOrder', relation: 'before_days', value: 90 },
  { field: 'joined', relation: 'within_days', value: 30 },
  { field: 'location', relation: 'is', value: 'IR' },
  { field: 'location', relation: 'is_not', value: 'IR-23' },
  { field: 'tag', relation: 'has', value: 'vip' },
  { field: 'marketing', relation: 'is', value: 'not_subscribed' },
  { field: 'account', relation: 'is_not', value: 'disabled' },
];
const SEGMENT: Segment = {
  id: 'seg_01jcz7m3k8e4rt5v6w7x8y9zab',
  name: 'Regulars',
  match: 'any',
  conditions: CONDITIONS,
  customersCount: 3,
  countedAt: '2026-12-25T10:00:00.000Z',
  createdAt: '2026-12-25T10:00:00.000Z',
  updatedAt: '2026-12-25T10:00:00.000Z',
  version: 1,
};

describe('the segment form (CUS-004)', () => {
  it('sends back what it was given, whatever the conditions', () => {
    const values = segmentValues(SEGMENT, EURO);
    expect(values.conditions[0]?.value).toBe('125.50');
    expect(values.conditions[5]).toMatchObject({ value: 'IR', region: 'IR-23' });
    expect(segmentBody(values, EURO)).toEqual({
      ok: true,
      body: { name: 'Regulars', match: 'any', conditions: CONDITIONS },
    });
  });

  it('starts with a condition to complete, and names what is missing', () => {
    expect(segmentBody(segmentValues(null, EURO), EURO)).toEqual({
      ok: false,
      issues: [
        { path: 'name', code: 'required' },
        { path: 'conditions.0.value', code: 'required' },
      ],
    });
  });

  it('refuses what is no amount, no count, no number of days, and too long', () => {
    const read = conditionsOf(
      [
        { ...freshCondition('totalSpent'), value: 'much' },
        { ...freshCondition('ordersCount'), value: '-1' },
        { ...freshCondition('lastOrder'), value: '0' },
        { ...freshCondition('joined'), value: '9999' },
        { ...freshCondition('tag'), value: 'x'.repeat(41) },
      ],
      EURO,
    );
    expect(!read.ok && read.issues.map(({ code }) => code)).toEqual([
      'invalid_amount',
      'invalid_quantity',
      'invalid_days',
      'invalid_days',
      'too_big',
    ]);
    expect(
      segmentBody({ ...segmentValues(SEGMENT, EURO), name: 'x'.repeat(101) }, EURO),
    ).toMatchObject({ issues: [{ path: 'name', code: 'too_big' }] });
  });

  it('begins every field with a comparison it has', () => {
    for (const field of ['marketing', 'account'] as const) {
      expect(conditionsOf([freshCondition(field)], EURO).ok).toBe(true);
    }
    for (const [field, [first]] of Object.entries(RELATIONS)) {
      expect(freshCondition(field as keyof typeof RELATIONS).relation).toBe(first);
    }
  });
});
