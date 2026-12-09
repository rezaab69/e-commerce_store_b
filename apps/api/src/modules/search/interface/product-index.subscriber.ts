// The search index follows the catalog (system architecture §11; P2.5.3): product, stock and
// collection events, each queued in the store's own table in the event's unit of work, with no
// network call inside it. Once the unit commits, a sync of the store is asked for; when that
// request is lost, the hourly consistency check asks again.
import {
  collectionCreated,
  collectionDeleted,
  collectionUpdated,
  type EventEnvelope,
  inventoryLevelChanged,
  productCreated,
  productDeleted,
  productUpdated,
} from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, type IdPrefix, type Uuid } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { ProductIndexing } from '../application/indexing.ts';
import type { QueueTargetKind, SyncRequests } from '../application/ports.ts';

function uuidOf(prefix: IdPrefix, typeId: string): Uuid {
  const decoded = decodeTypeId(prefix, typeId);
  // The envelope was checked against its contract: a wrong prefix is a defect of the producer.
  if (!decoded.ok) throw new UnrecoverableError(`${typeId} is not a ${prefix} identifier`);
  return decoded.value;
}

/** The change an event names, or null for one this subscriber does not handle. */
function changeOf(event: EventEnvelope): [QueueTargetKind | 'variant', Uuid] | null {
  switch (event.type) {
    case productCreated.type:
    case productUpdated.type:
    case productDeleted.type: {
      const { productId } = productDeleted.data.pick({ productId: true }).parse(event.data);
      return ['product', uuidOf(ID_PREFIXES.product, productId)];
    }
    case inventoryLevelChanged.type: {
      const { variantId } = inventoryLevelChanged.data.parse(event.data);
      return ['variant', uuidOf(ID_PREFIXES.variant, variantId)];
    }
    case collectionCreated.type:
    case collectionUpdated.type:
    case collectionDeleted.type: {
      const { collectionId } = collectionUpdated.data.parse(event.data);
      return ['collection', uuidOf(ID_PREFIXES.collection, collectionId)];
    }
    default:
      return null;
  }
}

export class ProductIndexSubscriber implements EventSubscriber {
  readonly name = 'search.index_products';
  readonly events = [
    productCreated,
    productUpdated,
    productDeleted,
    inventoryLevelChanged,
    collectionCreated,
    collectionUpdated,
    collectionDeleted,
  ];
  readonly #indexing: Pick<ProductIndexing, 'recordChange'>;
  readonly #units: Pick<UnitOfWork, 'context' | 'afterCommit'>;
  readonly #syncs: SyncRequests;
  readonly #onFailure: (error: unknown) => void;

  constructor(
    indexing: Pick<ProductIndexing, 'recordChange'>,
    units: Pick<UnitOfWork, 'context' | 'afterCommit'>,
    syncs: SyncRequests,
    onFailure: (error: unknown) => void,
  ) {
    this.#indexing = indexing;
    this.#units = units;
    this.#syncs = syncs;
    this.#onFailure = onFailure;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const change = changeOf(event);
    if (change === null) {
      throw new UnrecoverableError(`search.index_products does not handle ${event.type}`);
    }
    if (!(await this.#indexing.recordChange(...change))) return;
    const { storeId } = this.#units.context;
    await this.#units.afterCommit(() => this.#syncs.request(storeId).catch(this.#onFailure));
  }
}
