import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { evaluateFlag, type FlagDefinition, percentageBucket } from './flag-rules.ts';

const storeA = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const storeB = '0193c0a0-0000-7000-8000-00000000000b' as Uuid;

function flag(enabled: boolean, rules: FlagDefinition['rules']): FlagDefinition {
  return { key: 'new_checkout', enabled, rules };
}

const merchant = { storeId: storeA, staff: false };

describe('evaluateFlag', () => {
  it('is off while the flag is disabled, whatever its rules (a kill switch)', () => {
    expect(evaluateFlag(flag(false, null), merchant)).toEqual({ value: false, reason: 'DISABLED' });
    expect(evaluateFlag(flag(false, { stores: [storeA] }), merchant).value).toBe(false);
  });

  it('is on for everyone when enabled without rules', () => {
    expect(evaluateFlag(flag(true, null), merchant)).toEqual({ value: true, reason: 'STATIC' });
    expect(evaluateFlag(flag(true, null), { staff: false }).value).toBe(true);
  });

  it('is on for the listed stores only', () => {
    const rules = { stores: [storeA] };

    expect(evaluateFlag(flag(true, rules), merchant)).toEqual({
      value: true,
      reason: 'TARGETING_MATCH',
    });
    expect(evaluateFlag(flag(true, rules), { storeId: storeB, staff: false })).toEqual({
      value: false,
      reason: 'DEFAULT',
    });
    expect(evaluateFlag(flag(true, rules), { staff: false }).value).toBe(false);
  });

  it('is on for platform staff when the flag is staff-only', () => {
    const rules = { staff: true };

    expect(evaluateFlag(flag(true, rules), { storeId: storeA, staff: true })).toEqual({
      value: true,
      reason: 'TARGETING_MATCH',
    });
    expect(evaluateFlag(flag(true, rules), { staff: true }).value).toBe(true);
    expect(evaluateFlag(flag(true, rules), merchant).value).toBe(false);
  });

  it('is on for a stable share of stores', () => {
    const stores = Array.from(
      { length: 2_000 },
      (_, index) => `0193c0a0-0000-7000-8000-${index.toString(16).padStart(12, '0')}` as Uuid,
    );
    const on = (percentage: number) =>
      stores.filter(
        (storeId) => evaluateFlag(flag(true, { percentage }), { storeId, staff: false }).value,
      );

    expect(on(0)).toEqual([]);
    expect(on(100)).toHaveLength(2_000);
    expect(on(25).length).toBeGreaterThan(400);
    expect(on(25).length).toBeLessThan(600);
    // Raising the percentage only adds stores.
    expect(on(50).filter((storeId) => on(25).includes(storeId))).toEqual(on(25));
    expect(evaluateFlag(flag(true, { percentage: 100 }), merchant).reason).toBe('SPLIT');
    expect(evaluateFlag(flag(true, { percentage: 100 }), { staff: false }).value).toBe(false);
  });

  it('is on when any audience matches', () => {
    const rules = { stores: [storeB], staff: true, percentage: 0 };

    expect(evaluateFlag(flag(true, rules), { storeId: storeB, staff: false }).value).toBe(true);
    expect(evaluateFlag(flag(true, rules), { storeId: storeA, staff: true }).value).toBe(true);
    expect(evaluateFlag(flag(true, rules), merchant).value).toBe(false);
  });
});

describe('percentageBucket', () => {
  it('places a store in the same bucket of 0–9999 every time, per flag', () => {
    const bucket = percentageBucket('new_checkout', storeA);

    expect(bucket).toBe(percentageBucket('new_checkout', storeA));
    expect(bucket).toBeGreaterThanOrEqual(0);
    expect(bucket).toBeLessThan(10_000);
    expect(Number.isInteger(bucket)).toBe(true);
  });

  it('spreads stores differently for different flags', () => {
    const stores = Array.from(
      { length: 100 },
      (_, index) => `0193c0a0-0000-7000-8000-${index.toString(16).padStart(12, '0')}` as Uuid,
    );
    const same = stores.filter(
      (storeId) => percentageBucket('a_flag', storeId) === percentageBucket('b_flag', storeId),
    );

    expect(same.length).toBeLessThan(5);
  });
});
