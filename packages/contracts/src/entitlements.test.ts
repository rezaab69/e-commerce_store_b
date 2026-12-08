import { describe, expect, it } from 'vitest';

import {
  ENTITLEMENT_KEYS,
  ENTITLEMENT_KINDS,
  Entitlements,
  entitlementValueSchema,
  FeatureFlagKey,
  isEntitlementKey,
} from './entitlements.ts';

const generous: Entitlements = {
  'stores.max': null,
  'staff.max': 15,
  'products.max': 100_000,
  'storage.max_bytes': 50_000_000_000,
  'themes.max_instances': 20,
  'domains.custom': true,
  'discounts.automatic': true,
  'checkout.abandoned_recovery': true,
  'analytics.reports': true,
  'api.access': true,
  'branding.remove_badge': true,
  transaction_fee_bps: 0,
  'support.level': 'priority',
};

describe('the entitlement vocabulary (product vision §9)', () => {
  it('describes every key of the catalog in the schema, and nothing else', () => {
    expect(Object.keys(Entitlements.shape).sort()).toEqual([...ENTITLEMENT_KEYS].sort());
  });

  it('has the thirteen keys of product vision §9', () => {
    expect(ENTITLEMENT_KEYS).toHaveLength(13);
    expect(Object.values(ENTITLEMENT_KINDS).filter((kind) => kind === 'limit')).toHaveLength(5);
    expect(Object.values(ENTITLEMENT_KINDS).filter((kind) => kind === 'feature')).toHaveLength(6);
  });

  it('tells its keys from other strings', () => {
    expect(isEntitlementKey('staff.max')).toBe(true);
    expect(isEntitlementKey('staff.min')).toBe(false);
  });

  it('accepts a complete set, with null as unlimited', () => {
    expect(Entitlements.parse(generous)).toEqual(generous);
  });

  it('refuses a missing key, an unknown key, a negative limit and a fraction', () => {
    const missing: Partial<Entitlements> = { ...generous };
    delete missing['api.access'];
    expect(Entitlements.safeParse(missing).success).toBe(false);
    expect(Entitlements.safeParse({ ...generous, 'seats.max': 1 }).success).toBe(false);
    expect(Entitlements.safeParse({ ...generous, 'staff.max': -1 }).success).toBe(false);
    expect(Entitlements.safeParse({ ...generous, 'staff.max': 1.5 }).success).toBe(false);
    expect(Entitlements.safeParse({ ...generous, transaction_fee_bps: 10_001 }).success).toBe(
      false,
    );
    expect(Entitlements.safeParse({ ...generous, 'support.level': 'gold' }).success).toBe(false);
  });

  it('checks one value by its key, as an override of that key', () => {
    expect(entitlementValueSchema('staff.max').safeParse(3).success).toBe(true);
    expect(entitlementValueSchema('staff.max').safeParse(null).success).toBe(true);
    expect(entitlementValueSchema('staff.max').safeParse(true).success).toBe(false);
    expect(entitlementValueSchema('domains.custom').safeParse(true).success).toBe(true);
    expect(entitlementValueSchema('domains.custom').safeParse(1).success).toBe(false);
  });
});

describe('feature flag keys', () => {
  it('are short lowercase identifiers', () => {
    for (const key of ['new_checkout', 'catalog.bulk-edit', 'p2.media']) {
      expect(FeatureFlagKey.safeParse(key).success, key).toBe(true);
    }
    for (const key of ['', 'x', 'New', '1st', 'has space', 'a'.repeat(65)]) {
      expect(FeatureFlagKey.safeParse(key).success, key).toBe(false);
    }
  });
});
