import { OpenFeature } from '@openfeature/server-sdk';
import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  CacheInvalidationBus,
  type InvalidationChannel,
} from '../../../runtime/cache/cache-invalidation.ts';
import { STAFF_TOPIC } from '../application/feature-flags.ts';
import { FLAGS_TOPIC, FlagDefinitions } from '../application/flag-definitions.ts';
import type { StoredFlag } from '../application/ports.ts';
import { DatabaseFlagProvider } from './database-flag-provider.ts';
import { OpenFeatureFlags } from './open-feature-flags.ts';

const storeA = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const storeB = '0193c0a0-0000-7000-8000-00000000000b' as Uuid;
const ada = '0193c0a0-0000-7000-8000-0000000000ad' as Uuid;

function stored(key: string, enabled: boolean, rules: unknown): StoredFlag {
  return {
    id: storeA,
    key,
    description: key,
    enabled,
    rules,
    updatedAt: new Date('2026-12-08T10:00:00Z'),
  };
}

let domains = 0;

async function setup(flags: StoredFlag[]) {
  const clock = manualClock('2026-12-08T10:00:00Z');
  const channel: InvalidationChannel = {
    publish: () => Promise.resolve(),
    listen: () => undefined,
  };
  const bus = new CacheInvalidationBus(channel, clock, () => undefined);
  const staff = new Set<Uuid>();
  let lists = 0;
  const definitions = new FlagDefinitions(
    {
      list: () => {
        lists += 1;
        return Promise.resolve([...flags]);
      },
    },
    clock,
    bus,
  );
  domains += 1;
  const domain = `test-${String(domains)}`;
  const adapter = await OpenFeatureFlags.create(
    domain,
    new DatabaseFlagProvider(definitions),
    definitions,
    { isActiveStaff: (userId) => Promise.resolve(staff.has(userId)) },
    clock,
    bus,
  );
  return { adapter, bus, staff, domain, lists: () => lists };
}

describe('feature flags through OpenFeature', () => {
  it('evaluates every flag for a store, and an unknown flag as off', async () => {
    const { adapter } = await setup([
      stored('everyone', true, null),
      stored('store_a', true, { stores: [storeA] }),
      stored('killed', false, null),
      stored('broken', true, { audience: 'all' }),
    ]);

    expect(await adapter.evaluateAll({ storeId: storeA })).toEqual({
      broken: false,
      everyone: true,
      killed: false,
      store_a: true,
    });
    expect(await adapter.isEnabled('store_a', { storeId: storeB })).toBe(false);
    expect(await adapter.isEnabled('missing', { storeId: storeA })).toBe(false);
  });

  it('answers the default for a flag asked as anything but a switch', async () => {
    const { domain } = await setup([stored('everyone', true, null)]);
    const client = OpenFeature.getClient(domain);

    const details = await Promise.all([
      client.getStringDetails('everyone', 'fallback'),
      client.getNumberDetails('everyone', 7),
      client.getObjectDetails('everyone', { a: 1 }),
    ]);

    expect(details.map(({ value, errorCode }) => [value, errorCode])).toEqual([
      ['fallback', 'TYPE_MISMATCH'],
      [7, 'TYPE_MISMATCH'],
      [{ a: 1 }, 'TYPE_MISMATCH'],
    ]);
  });

  it('caches the flags until they are invalidated', async () => {
    const { adapter, bus, lists } = await setup([stored('everyone', true, null)]);

    await adapter.evaluateAll({});
    await adapter.evaluateAll({ storeId: storeA });
    expect(lists()).toBe(1);

    await bus.publish(FLAGS_TOPIC, '*');
    await adapter.evaluateAll({});
    expect(lists()).toBe(2);
  });

  it('turns a staff-only flag on for staff, following the staff invalidation', async () => {
    const { adapter, bus, staff } = await setup([stored('preview', true, { staff: true })]);
    expect(await adapter.isEnabled('preview', { userId: ada })).toBe(false);

    staff.add(ada);
    expect(await adapter.isEnabled('preview', { userId: ada })).toBe(false);
    await bus.publish(STAFF_TOPIC, ada);
    expect(await adapter.isEnabled('preview', { userId: ada, storeId: storeB })).toBe(true);

    staff.delete(ada);
    await bus.publish(STAFF_TOPIC, '*');
    expect(await adapter.isEnabled('preview', { userId: ada })).toBe(false);
  });

  it('leaves its domain to the no-op provider when the application stops', async () => {
    const { adapter, domain } = await setup([stored('everyone', true, null)]);

    await adapter.onApplicationShutdown();

    expect(OpenFeature.getProviderMetadata(domain).name).toBe('No-op Provider');
    expect(await adapter.isEnabled('everyone', {})).toBe(false);
  });
});
