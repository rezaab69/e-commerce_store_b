import type { Entitlements } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import {
  effectiveEntitlements,
  highestLimit,
  StoreEntitlements,
  type StoredOverride,
} from './store-entitlements.ts';

const now = new Date('2026-12-08T10:00:00Z');

const growth: Entitlements = {
  'stores.max': 3,
  'staff.max': 5,
  'products.max': 10_000,
  'storage.max_bytes': 10_737_418_240,
  'themes.max_instances': 10,
  'domains.custom': true,
  'discounts.automatic': true,
  'checkout.abandoned_recovery': true,
  'analytics.reports': true,
  'api.access': false,
  'branding.remove_badge': false,
  transaction_fee_bps: 0,
  'support.level': 'standard',
};

function override(key: string, value: unknown, expiresAt: Date | null = null): StoredOverride {
  return { key, value, expiresAt };
}

describe('effectiveEntitlements', () => {
  it('is the plan’s entitlements without overrides', () => {
    expect(effectiveEntitlements(growth, [], now)).toEqual(growth);
  });

  it('replaces a key by its override until the override expires', () => {
    const overrides = [
      override('staff.max', 25, new Date('2026-12-08T10:00:01Z')),
      override('api.access', true),
      override('products.max', null, now),
    ];

    expect(effectiveEntitlements(growth, overrides, now)).toEqual({
      ...growth,
      'staff.max': 25,
      'api.access': true,
    });
  });

  it('ignores an override of an unknown key or with a value of the wrong kind', () => {
    const overrides = [
      override('seats.max', 3),
      override('staff.max', true),
      override('staff.max', -1),
      override('support.level', 'gold'),
    ];

    expect(effectiveEntitlements(growth, overrides, now)).toEqual(growth);
  });
});

describe('StoreEntitlements', () => {
  const entitlements = new StoreEntitlements({ ...growth, 'products.max': null });

  it('says whether a feature is included', () => {
    expect(entitlements.has('domains.custom')).toBe(true);
    expect(entitlements.has('api.access')).toBe(false);
  });

  it('gives a limit, null when unlimited', () => {
    expect(entitlements.limit('staff.max')).toBe(5);
    expect(entitlements.limit('products.max')).toBeNull();
  });

  it('allows usage up to the limit and refuses what goes beyond it, naming the entitlement', () => {
    expect(entitlements.assertWithinLimit('staff.max', 4).ok).toBe(true);
    expect(entitlements.assertWithinLimit('staff.max', 3, 2).ok).toBe(true);

    const refused = entitlements.assertWithinLimit('staff.max', 5);
    expect(refused.ok).toBe(false);
    expect(refused.ok ? undefined : refused.error).toMatchObject({
      code: 'plan_limit_exceeded',
      meta: { entitlement: 'staff.max', limit: 5 },
    });
    expect(entitlements.assertWithinLimit('staff.max', 4, 2).ok).toBe(false);
  });

  it('allows any usage of an unlimited entitlement', () => {
    expect(entitlements.assertWithinLimit('products.max', 1_000_000_000).ok).toBe(true);
  });

  it('refuses usage counted as negative or fractional, which is a bug of the caller', () => {
    expect(() => entitlements.assertWithinLimit('staff.max', -1)).toThrow();
    expect(() => entitlements.assertWithinLimit('staff.max', 1, 0.5)).toThrow();
  });

  it('gives every value, for the admin', () => {
    expect(entitlements.values['support.level']).toBe('standard');
  });
});

describe('highestLimit', () => {
  it('is the largest limit among several stores, null when one of them is unlimited', () => {
    const of = (stores: number | null) =>
      new StoreEntitlements({ ...growth, 'stores.max': stores });

    expect(highestLimit([of(1), of(3), of(2)], 'stores.max')).toBe(3);
    expect(highestLimit([of(1), of(null)], 'stores.max')).toBeNull();
  });

  it('needs at least one store', () => {
    expect(() => highestLimit([], 'stores.max')).toThrow();
  });
});
