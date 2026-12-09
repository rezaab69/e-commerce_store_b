// The catalog's adapters to the platform: `product.*` events into the outbox of the current unit of
// work, the store's plan through billing's `EntitlementsService`, and the media library through
// media's `MediaAccess` (each module only through the other's index).
import {
  collectionCreated,
  collectionDeleted,
  collectionUpdated,
  productCreated,
  productDeleted,
  productUpdated,
} from '@sb/contracts';
import {
  type AppError,
  encodeTypeId,
  ID_PREFIXES,
  invariant,
  type Result,
  type Uuid,
} from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { EntitlementsService } from '../../billing/index.ts';
import type { MediaAccess, MediaView } from '../../media/index.ts';
import type {
  CollectionEventKind,
  CollectionEvents,
  CollectionRef,
} from '../application/collection-ports.ts';
import type {
  CatalogImage,
  CatalogMedia,
  ProductEventKind,
  ProductEvents,
  ProductLimits,
  ProductStatus,
} from '../application/ports.ts';

export class OutboxProductEvents implements ProductEvents {
  readonly #units: UnitOfWork;

  constructor(units: UnitOfWork) {
    this.#units = units;
  }

  async record(
    kind: ProductEventKind,
    product: { readonly id: Uuid; readonly handle: string; readonly status: ProductStatus },
    occurredAt: Date,
  ): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Product events are recorded in a unit of work');
    const { context } = this.#units;
    const common = {
      aggregateId: product.id,
      storeId: context.storeId,
      actor:
        context.actor.kind === 'user'
          ? ({ type: 'user', id: context.actor.userId } as const)
          : ({ type: 'system', id: null } as const),
      occurredAt,
    };
    const productId = encodeTypeId(ID_PREFIXES.product, product.id);
    if (kind === 'deleted') {
      await recordEvent(transaction, productDeleted, {
        ...common,
        data: { productId, handle: product.handle },
      });
      return;
    }
    await recordEvent(transaction, kind === 'created' ? productCreated : productUpdated, {
      ...common,
      data: { productId, handle: product.handle, status: product.status },
    });
  }
}

const COLLECTION_EVENTS = {
  created: collectionCreated,
  updated: collectionUpdated,
  deleted: collectionDeleted,
} as const;

export class OutboxCollectionEvents implements CollectionEvents {
  readonly #units: Pick<UnitOfWork, 'context' | 'controlTransaction'>;

  constructor(units: Pick<UnitOfWork, 'context' | 'controlTransaction'>) {
    this.#units = units;
  }

  async record(
    kind: CollectionEventKind,
    collection: CollectionRef,
    occurredAt: Date,
  ): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Collection events are recorded in a unit of work');
    const { context } = this.#units;
    await recordEvent(transaction, COLLECTION_EVENTS[kind], {
      aggregateId: collection.id,
      storeId: context.storeId,
      // The merchant who acted; the worker's matching is the system's.
      actor:
        context.actor.kind === 'user'
          ? { type: 'user', id: context.actor.userId }
          : { type: 'system', id: null },
      occurredAt,
      data: {
        collectionId: encodeTypeId(ID_PREFIXES.collection, collection.id),
        handle: collection.handle,
        kind: collection.kind,
      },
    });
  }
}

/** `products.max` of the store's plan: a fair-use ceiling. */
export class EntitlementProductLimits implements ProductLimits {
  readonly #entitlements: EntitlementsService;

  constructor(entitlements: EntitlementsService) {
    this.#entitlements = entitlements;
  }

  allowsMore(storeId: Uuid, products: number, adding: number): Promise<Result<void, AppError>> {
    return this.#entitlements.assertWithinLimit(storeId, 'products.max', products, adding);
  }
}

function imageOf(view: MediaView): CatalogImage {
  return { id: view.id, alt: view.alt, width: view.width, height: view.height, image: view.image };
}

function imagesOf(views: ReadonlyMap<Uuid, MediaView>): ReadonlyMap<Uuid, CatalogImage> {
  return new Map([...views].map(([id, view]) => [id, imageOf(view)]));
}

export class MediaLibraryImages implements CatalogMedia {
  readonly #access: MediaAccess;

  constructor(access: MediaAccess) {
    this.#access = access;
  }

  async usableImages(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, CatalogImage>> {
    return imagesOf(await this.#access.usableImages(ids));
  }

  async images(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, CatalogImage>> {
    return imagesOf(await this.#access.views(ids));
  }
}
