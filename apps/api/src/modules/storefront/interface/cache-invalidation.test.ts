import {
  type EventEnvelope,
  menuUpdated,
  storeCreated,
  inventoryLevelChanged,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import type { JobQueue } from '../../../runtime/queue/job.ts';
import { CacheInvalidationProcessor } from './cache-invalidation.processor.ts';
import { CacheInvalidationSubscriber } from './cache-invalidation.subscriber.ts';

const store = encodeTypeId(ID_PREFIXES.store, '0190f8a4-3b2c-7d6e-8f00-000000000001' as Uuid);
const menu = encodeTypeId(ID_PREFIXES.menu, '0190f8a4-3b2c-7d6e-8f00-000000000006' as Uuid);
const variant = '0190f8a4-3b2c-7d6e-8f00-000000000003' as Uuid;

function envelope(type: string, data: Record<string, unknown>): EventEnvelope {
  return {
    id: encodeTypeId(ID_PREFIXES.event, '0190f8a4-3b2c-7d6e-8f00-0000000000ee' as Uuid),
    type,
    version: 1,
    occurredAt: '2026-12-18T10:00:00.000Z',
    storeId: store,
    actor: { type: 'system', id: null },
    data,
  };
}

function setup(add: JobQueue['add'] = vi.fn(() => Promise.resolve({ id: '1' }))) {
  const committed: (() => Promise<void>)[] = [];
  const queue = { name: 'storefront-cache', add } as unknown as JobQueue;
  const failures: unknown[] = [];
  const subscriber = new CacheInvalidationSubscriber(
    { settings: () => Promise.resolve(new Map()) },
    {
      afterCommit: (work) => {
        committed.push(work);
        return Promise.resolve();
      },
    },
    queue,
    (error) => failures.push(error),
  );
  return {
    subscriber,
    add,
    failures,
    commit: async () => {
      for (const work of committed) await work();
    },
  };
}

describe('CacheInvalidationSubscriber', () => {
  it('enqueues the invalidation only once the unit has committed', async () => {
    const { subscriber, add, commit } = setup();

    await subscriber.handle(envelope(menuUpdated.type, { menuId: menu, handle: 'main' }));
    expect(add).not.toHaveBeenCalled();
    await commit();

    expect(add).toHaveBeenCalledWith(
      'storefront-cache.invalidate',
      { tags: [`menu:${menu}`], storeTag: `store:${store}` },
      expect.objectContaining({ attempts: 8 }),
    );
  });

  it('enqueues nothing for the stock of a variant that is gone', async () => {
    const { subscriber, add, commit } = setup();
    const stock = {
      variantId: encodeTypeId(ID_PREFIXES.variant, variant),
      locationId: encodeTypeId(
        ID_PREFIXES.location,
        '0190f8a4-3b2c-7d6e-8f00-000000000009' as Uuid,
      ),
      onHand: 1,
      available: 1,
    };

    await subscriber.handle(envelope(inventoryLevelChanged.type, stock));
    await commit();

    expect(add).not.toHaveBeenCalled();
  });

  it('reports a job it could not enqueue, as the unit has committed already', async () => {
    const lost = new Error('Valkey is unreachable');
    const { subscriber, failures, commit } = setup(vi.fn(() => Promise.reject(lost)));

    await subscriber.handle(envelope(menuUpdated.type, { menuId: menu, handle: 'main' }));
    await commit();

    expect(failures).toEqual([lost]);
  });

  it('fails for good on an event it cannot handle', async () => {
    const { subscriber } = setup();
    const created = { storeId: store, organizationId: 'org_x', handle: 'h' };

    await expect(subscriber.handle(envelope(storeCreated.type, created))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });
});

describe('CacheInvalidationProcessor', () => {
  it('marks the tags, then purges the store at the CDN', async () => {
    const calls: string[] = [];
    const processor = new CacheInvalidationProcessor(
      {
        invalidate: (tags) => {
          calls.push(`tags ${tags.join(' ')}`);
          return Promise.resolve();
        },
      },
      {
        purge: (tags) => {
          calls.push(`cdn ${tags.join(' ')}`);
          return Promise.resolve();
        },
      },
    );

    await expect(
      processor.process({ tags: ['product:prd_1', 'product:prd_2'], storeTag: 'store:store_1' }),
    ).resolves.toEqual({ tags: 2 });
    expect(calls).toEqual(['tags product:prd_1 product:prd_2', 'cdn store:store_1']);
  });

  it('accepts only well-formed tags', () => {
    const { payload } = new CacheInvalidationProcessor(
      { invalidate: () => Promise.resolve() },
      { purge: () => Promise.resolve() },
    ).job;
    expect(payload.safeParse({ tags: ['product:prd_1'], storeTag: 'store:s1' }).success).toBe(true);
    expect(payload.safeParse({ tags: ['user:usr_1'], storeTag: 'store:s1' }).success).toBe(false);
    expect(payload.safeParse({ tags: [], storeTag: 'store:s1' }).success).toBe(false);
    expect(payload.safeParse({ tags: ['menu:m'], storeTag: 'menu:m' }).success).toBe(false);
  });
});
