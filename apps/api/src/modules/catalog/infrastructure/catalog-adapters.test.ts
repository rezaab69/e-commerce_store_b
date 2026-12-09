import {
  appError,
  createUuidV7Generator,
  encodeTypeId,
  ID_PREFIXES,
  ok,
  type Uuid,
} from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { EntitlementsService } from '../../billing/index.ts';
import type { MediaAccess, MediaView } from '../../media/index.ts';
import {
  EntitlementProductLimits,
  MediaLibraryImages,
  OutboxCollectionEvents,
  OutboxProductEvents,
} from './catalog-adapters.ts';

const ids = createUuidV7Generator();
const STORE = ids.next();
const USER = ids.next();
const PRODUCT = ids.next();
const NOW = new Date('2026-12-09T10:00:00.000Z');

/** A unit of work whose control transaction records the outbox rows it is given. */
function unitOf(context: StoreContext): { units: UnitOfWork; rows: Record<string, unknown>[] } {
  const rows: Record<string, unknown>[] = [];
  const transaction = {
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        rows.push(row);
        return Promise.resolve();
      },
    }),
  };
  // Verified boundary: the adapter uses only `context` and `controlTransaction()`.
  const units = { context, controlTransaction: () => transaction } as unknown as UnitOfWork;
  return { units, rows };
}

describe('product events in the outbox (API design §11.2)', () => {
  it('name the merchant who acted, the product and its handle and status', async () => {
    const { units, rows } = unitOf({
      storeId: STORE,
      actor: {
        kind: 'user',
        userId: USER,
        organizationRole: 'owner',
        storeRoleId: null,
        permissions: new Set(),
      },
    });
    const events = new OutboxProductEvents(units);

    await events.record('created', { id: PRODUCT, handle: 'lamp', status: 'draft' }, NOW);
    await events.record('updated', { id: PRODUCT, handle: 'lamp', status: 'active' }, NOW);
    await events.record('deleted', { id: PRODUCT, handle: 'lamp', status: 'active' }, NOW);

    const productId = encodeTypeId(ID_PREFIXES.product, PRODUCT);
    expect(rows).toEqual([
      expect.objectContaining({
        type: 'product.created',
        aggregateType: 'product',
        aggregateId: PRODUCT,
        storeId: STORE,
        actorType: 'user',
        actorId: USER,
        occurredAt: NOW,
        payload: { productId, handle: 'lamp', status: 'draft' },
      }),
      expect.objectContaining({
        type: 'product.updated',
        payload: { productId, handle: 'lamp', status: 'active' },
      }),
      expect.objectContaining({ type: 'product.deleted', payload: { productId, handle: 'lamp' } }),
    ]);
  });

  it('come from the system when a job or task acted', async () => {
    const { units, rows } = unitOf({
      storeId: STORE,
      actor: { kind: 'system', task: 'media-release' },
    });
    await new OutboxProductEvents(units).record(
      'updated',
      { id: PRODUCT, handle: 'lamp', status: 'draft' },
      NOW,
    );
    expect(rows[0]).toMatchObject({ actorType: 'system', actorId: null });
  });
});

describe('collection events in the outbox (API design §11.2)', () => {
  it('name the collection, its handle and kind, and who acted: the merchant or the worker', async () => {
    const merchant = unitOf({
      storeId: STORE,
      actor: {
        kind: 'user',
        userId: USER,
        organizationRole: 'owner',
        storeRoleId: null,
        permissions: new Set(),
      },
    });
    const worker = unitOf({
      storeId: STORE,
      actor: { kind: 'job', job: 'events.deliver', jobId: '1' },
    });
    const collection = { id: PRODUCT, handle: 'summer', kind: 'automated' } as const;

    await new OutboxCollectionEvents(merchant.units).record('created', collection, NOW);
    await new OutboxCollectionEvents(merchant.units).record('deleted', collection, NOW);
    await new OutboxCollectionEvents(worker.units).record('updated', collection, NOW);

    const payload = {
      collectionId: encodeTypeId(ID_PREFIXES.collection, PRODUCT),
      handle: 'summer',
      kind: 'automated',
    };
    expect(merchant.rows).toEqual([
      expect.objectContaining({
        type: 'collection.created',
        aggregateType: 'collection',
        aggregateId: PRODUCT,
        actorType: 'user',
        actorId: USER,
        payload,
      }),
      expect.objectContaining({ type: 'collection.deleted', payload }),
    ]);
    expect(worker.rows).toEqual([
      expect.objectContaining({ type: 'collection.updated', actorType: 'system', actorId: null }),
    ]);
  });
});

describe('the plan’s product limit', () => {
  it('asks the entitlements for products.max', async () => {
    const calls: unknown[][] = [];
    const entitlements = {
      assertWithinLimit: (...args: unknown[]) => {
        calls.push(args);
        return Promise.resolve(
          args[2] === 10
            ? { ok: false, error: appError('plan_limit_exceeded', 'No more.') }
            : ok(undefined),
        );
      },
    } as unknown as EntitlementsService;
    const limits = new EntitlementProductLimits(entitlements);

    expect((await limits.allowsMore(STORE, 3, 1)).ok).toBe(true);
    expect(await limits.allowsMore(STORE, 10, 1)).toMatchObject({
      ok: false,
      error: { code: 'plan_limit_exceeded' },
    });
    expect(calls).toEqual([
      [STORE, 'products.max', 3, 1],
      [STORE, 'products.max', 10, 1],
    ]);
  });
});

describe('images of the media library', () => {
  it('are what products show of each media: its size, text and URLs', async () => {
    const id = ids.next();
    const view = {
      id,
      alt: 'A lamp',
      width: 800,
      height: 600,
      image: {
        thumbnailUrl: 'https://img.test/t',
        sizes: [{ width: 640, url: 'https://img.test/640' }],
      },
      filename: 'lamp.png',
    } as unknown as MediaView;
    const lookups: string[] = [];
    const access = {
      usableImages: (wanted: readonly Uuid[]) => {
        lookups.push(`usable:${String(wanted.length)}`);
        return Promise.resolve(new Map([[id, view]]));
      },
      views: (wanted: readonly Uuid[]) => {
        lookups.push(`views:${String(wanted.length)}`);
        return Promise.resolve(new Map([[id, view]]));
      },
    } as unknown as MediaAccess;
    const images = new MediaLibraryImages(access);

    const expected = { id, alt: 'A lamp', width: 800, height: 600, image: view.image };
    expect((await images.usableImages([id])).get(id)).toEqual(expected);
    expect((await images.images([id, id])).get(id)).toEqual(expected);
    expect(lookups).toEqual(['usable:1', 'views:2']);
  });
});
