import type { EventEnvelope } from '@sb/contracts';
import { createUuidV7Generator, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { CollectionMembership } from '../application/collection-membership.ts';
import { CollectionMembershipSubscriber } from './collection-membership.subscriber.ts';

const ids = createUuidV7Generator();
const ID = ids.next();

function envelope(type: string, data: Record<string, unknown>): EventEnvelope {
  return {
    id: encodeTypeId(ID_PREFIXES.event, ids.next()),
    type,
    version: 1,
    storeId: encodeTypeId(ID_PREFIXES.store, ids.next()),
    occurredAt: '2026-12-09T10:00:00.000Z',
    actor: { type: 'system', id: null },
    data,
  };
}

describe('the collection matching subscriber (CAT-005)', () => {
  it('hands each event to the matching it calls for', async () => {
    const calls: [string, Uuid][] = [];
    const record = (name: string) => (id: Uuid) => {
      calls.push([name, id]);
      return Promise.resolve();
    };
    // Verified boundary: the subscriber calls only these four methods.
    const membership = {
      productChanged: record('productChanged'),
      productDeleted: record('productDeleted'),
      stockChanged: record('stockChanged'),
      collectionChanged: record('collectionChanged'),
    } as unknown as CollectionMembership;
    const subscriber = new CollectionMembershipSubscriber(membership);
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
    for (const type of ['collection.created', 'collection.updated']) {
      await subscriber.handle(
        envelope(type, { collectionId: collection, handle: 'a', kind: 'automated' }),
      );
    }

    expect(subscriber.name).toBe('catalog.collection_membership');
    expect(calls).toEqual([
      ['productChanged', ID],
      ['productChanged', ID],
      ['productDeleted', ID],
      ['stockChanged', ID],
      ['collectionChanged', ID],
      ['collectionChanged', ID],
    ]);
    await expect(subscriber.handle(envelope('order.placed', {}))).rejects.toThrow(
      /does not handle/u,
    );
    await expect(
      subscriber.handle(
        envelope('collection.updated', { collectionId: product, handle: 'a', kind: 'manual' }),
      ),
    ).rejects.toThrow();
  });
});
