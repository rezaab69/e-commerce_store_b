import type { Entitlements } from '@sb/contracts';
import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  CacheInvalidationBus,
  type InvalidationChannel,
} from '../../../runtime/cache/cache-invalidation.ts';
import { ENTITLEMENTS_TOPIC, EntitlementsService } from './entitlements-service.ts';
import type { BillingRepository, StoredStoreEntitlements } from './ports.ts';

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

const storeA = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const storeB = '0193c0a0-0000-7000-8000-00000000000b' as Uuid;

/** Stores' stored entitlements, counting the queries. */
function repository(stores: Map<Uuid, StoredStoreEntitlements>) {
  const calls: (readonly Uuid[])[] = [];
  const repo: BillingRepository = {
    entitlementsOf: (ids) => {
      calls.push(ids);
      return Promise.resolve(
        new Map(ids.flatMap((id) => (stores.has(id) ? [[id, stores.get(id)!] as const] : []))),
      );
    },
    latestPlan: (code) =>
      Promise.resolve(code === 'growth' ? { id: storeA, entitlements: growth } : null),
    latestPlanIn: () => Promise.reject(new Error('not used')),
    insertTrial: () => Promise.reject(new Error('not used')),
    subscriptionStatus: () => Promise.reject(new Error('not used')),
    billingEmail: () => Promise.reject(new Error('not used')),
  };
  return { repo, calls };
}

function bus(): CacheInvalidationBus {
  const channel: InvalidationChannel = {
    publish: () => Promise.resolve(),
    listen: () => undefined,
  };
  return new CacheInvalidationBus(channel, manualClock('2026-12-08T10:00:00Z'), () => undefined);
}

function setup(stores: Map<Uuid, StoredStoreEntitlements>) {
  const clock = manualClock('2026-12-08T10:00:00Z');
  const invalidation = bus();
  const { repo, calls } = repository(stores);
  return {
    service: new EntitlementsService(repo, clock, invalidation),
    calls,
    clock,
    invalidation,
  };
}

describe('EntitlementsService', () => {
  it('answers has, limit and assertWithinLimit from the plan and the overrides', async () => {
    const { service } = setup(
      new Map([
        [
          storeA,
          { plan: growth, overrides: [{ key: 'api.access', value: true, expiresAt: null }] },
        ],
      ]),
    );

    expect(await service.has(storeA, 'api.access')).toBe(true);
    expect(await service.limit(storeA, 'staff.max')).toBe(5);
    expect((await service.assertWithinLimit(storeA, 'staff.max', 5)).ok).toBe(false);
    expect((await service.assertWithinLimit(storeA, 'staff.max', 4)).ok).toBe(true);
  });

  it('gives a partner’s development store the API, which the trial’s plan lacks', async () => {
    const { service } = setup(
      new Map([
        [storeA, { plan: growth, overrides: [], isDevelopment: true }],
        [storeB, { plan: growth, overrides: [], isDevelopment: false }],
      ]),
    );

    expect(await service.has(storeA, 'api.access')).toBe(true);
    expect(await service.limit(storeA, 'staff.max')).toBe(5);
    expect(await service.has(storeB, 'api.access')).toBe(false);
  });

  it('caches a store for 60 s and loads several stores in one query', async () => {
    const { service, calls, clock } = setup(
      new Map([
        [storeA, { plan: growth, overrides: [] }],
        [storeB, { plan: growth, overrides: [] }],
      ]),
    );

    await service.forStores([storeA, storeB]);
    await service.forStore(storeA);
    expect(calls).toEqual([[storeA, storeB]]);

    clock.advance(60_000);
    await service.forStore(storeA);
    expect(calls).toHaveLength(2);
  });

  it('loads a store again once it is invalidated, in this process or another', async () => {
    const stores = new Map([[storeA, { plan: growth, overrides: [] as const }]]);
    const { service, invalidation } = setup(stores);
    expect(await service.limit(storeA, 'staff.max')).toBe(5);

    stores.set(storeA, { plan: { ...growth, 'staff.max': 7 }, overrides: [] });
    expect(await service.limit(storeA, 'staff.max')).toBe(5);
    await service.invalidate(storeA);
    expect(await service.limit(storeA, 'staff.max')).toBe(7);

    stores.set(storeA, { plan: { ...growth, 'staff.max': 9 }, overrides: [] });
    await invalidation.publish(ENTITLEMENTS_TOPIC, '*');
    expect(await service.limit(storeA, 'staff.max')).toBe(9);
  });

  it('gives an organization the highest store limit of its open stores, or the trial plan’s', async () => {
    const { service } = setup(
      new Map([
        [storeA, { plan: { ...growth, 'stores.max': 1 }, overrides: [] }],
        [storeB, { plan: growth, overrides: [{ key: 'stores.max', value: 8, expiresAt: null }] }],
      ]),
    );

    expect(await service.organizationStoreLimit([])).toBe(3);
    expect(await service.organizationStoreLimit([storeA])).toBe(1);
    expect(await service.organizationStoreLimit([storeA, storeB])).toBe(8);
  });

  it('refuses a store without a subscription and a plan outside the vocabulary', async () => {
    const { service } = setup(new Map([[storeB, { plan: { 'stores.max': 1 }, overrides: [] }]]));

    await expect(service.forStore(storeA)).rejects.toThrow(/no subscription/);
    await expect(service.forStore(storeB)).rejects.toThrow(/do not fit/);
  });
});
