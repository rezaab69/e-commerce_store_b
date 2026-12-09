import type { EventEnvelope } from '@sb/contracts';
import { createUuidV7Generator, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { QueueTargetKind } from '../application/ports.ts';
import { ProductIndexSubscriber } from './product-index.subscriber.ts';

const ids = createUuidV7Generator();
const ID = ids.next();
const STORE = ids.next();

function envelope(type: string, data: Record<string, unknown>): EventEnvelope {
  return {
    id: encodeTypeId(ID_PREFIXES.event, ids.next()),
    type,
    version: 1,
    storeId: encodeTypeId(ID_PREFIXES.store, STORE),
    occurredAt: '2026-12-09T10:00:00.000Z',
    actor: { type: 'system', id: null },
    data,
  };
}

function subscriberWith(known: boolean) {
  const changes: [QueueTargetKind | 'variant', Uuid][] = [];
  const committed: (() => Promise<void>)[] = [];
  const requests: Uuid[] = [];
  const failures: unknown[] = [];
  const subscriber = new ProductIndexSubscriber(
    {
      recordChange: (kind, id) => {
        changes.push([kind, id]);
        return Promise.resolve(known);
      },
    },
    {
      context: { storeId: STORE, actor: { kind: 'system', task: 'test' } },
      afterCommit: (work) => {
        committed.push(work);
        return Promise.resolve();
      },
    },
    {
      request: (storeId) => {
        requests.push(storeId);
        return requests.length > 1
          ? Promise.reject(new Error('Valkey is down'))
          : Promise.resolve();
      },
    },
    (error) => failures.push(error),
  );
  return { subscriber, changes, committed, requests, failures };
}

describe('the product index subscriber (P2.5.3)', () => {
  it('queues the product, variant or collection each event names, and a sync after commit', async () => {
    const { subscriber, changes, committed, requests, failures } = subscriberWith(true);
    const product = encodeTypeId(ID_PREFIXES.product, ID);
    const collection = encodeTypeId(ID_PREFIXES.collection, ID);

    await subscriber.handle(
      envelope('product.created', { productId: product, handle: 'a', status: 'draft' }),
    );
    await subscriber.handle(
      envelope('product.updated', { productId: product, handle: 'a', status: 'active' }),
    );
    await subscriber.handle(envelope('product.deleted', { productId: product, handle: 'a' }));
    await subscriber.handle(
      envelope('inventory.level_changed', {
        variantId: encodeTypeId(ID_PREFIXES.variant, ID),
        locationId: encodeTypeId(ID_PREFIXES.location, ID),
        onHand: 1,
        available: 1,
      }),
    );
    for (const type of ['collection.created', 'collection.updated', 'collection.deleted']) {
      await subscriber.handle(
        envelope(type, { collectionId: collection, handle: 'a', kind: 'manual' }),
      );
    }

    expect(changes).toEqual([
      ['product', ID],
      ['product', ID],
      ['product', ID],
      ['variant', ID],
      ['collection', ID],
      ['collection', ID],
      ['collection', ID],
    ]);
    expect(requests).toEqual([]);
    expect(committed).toHaveLength(7);
    for (const work of committed) await work();
    expect(requests).toHaveLength(7);
    // A lost request is reported, not thrown: the change stays queued for the hourly check.
    expect(failures).toHaveLength(6);
  });

  it('asks for no sync when nothing was queued, and refuses events it does not handle', async () => {
    const { subscriber, committed } = subscriberWith(false);
    await subscriber.handle(
      envelope('inventory.level_changed', {
        variantId: encodeTypeId(ID_PREFIXES.variant, ID),
        locationId: encodeTypeId(ID_PREFIXES.location, ID),
        onHand: 1,
        available: 1,
      }),
    );
    expect(committed).toEqual([]);
    await expect(subscriber.handle(envelope('store.created', {}))).rejects.toThrow(
      /does not handle store.created/u,
    );
    await expect(
      subscriber.handle(envelope('product.deleted', { productId: 'col_x', handle: 'a' })),
    ).rejects.toThrow();
    expect(subscriber.name).toBe('search.index_products');
  });
});
