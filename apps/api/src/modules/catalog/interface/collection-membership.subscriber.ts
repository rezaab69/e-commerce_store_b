// The worker's matching of automated collections (CAT-005; system architecture §10.1): product,
// stock and collection events, each handled once in a unit of work of the event's store. A product
// or its stock changed: it joins or leaves collections. A collection's rules changed: it is rebuilt.
import {
  collectionCreated,
  collectionUpdated,
  type EventEnvelope,
  inventoryLevelChanged,
  productCreated,
  productDeleted,
  productUpdated,
} from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, type IdPrefix, type Uuid } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { CollectionMembership } from '../application/collection-membership.ts';

function uuidOf(prefix: IdPrefix, typeId: string): Uuid {
  const decoded = decodeTypeId(prefix, typeId);
  // The envelope was checked against its contract: a wrong prefix is a defect of the producer.
  if (!decoded.ok) throw new UnrecoverableError(`${typeId} is not a ${prefix} identifier`);
  return decoded.value;
}

export class CollectionMembershipSubscriber implements EventSubscriber {
  readonly name = 'catalog.collection_membership';
  readonly events = [
    productCreated,
    productUpdated,
    productDeleted,
    inventoryLevelChanged,
    collectionCreated,
    collectionUpdated,
  ];
  readonly #membership: CollectionMembership;

  constructor(membership: CollectionMembership) {
    this.#membership = membership;
  }

  async handle(event: EventEnvelope): Promise<void> {
    switch (event.type) {
      case productCreated.type:
      case productUpdated.type: {
        const { productId } = productUpdated.data.parse(event.data);
        await this.#membership.productChanged(uuidOf(ID_PREFIXES.product, productId));
        return;
      }
      case productDeleted.type: {
        const { productId } = productDeleted.data.parse(event.data);
        await this.#membership.productDeleted(uuidOf(ID_PREFIXES.product, productId));
        return;
      }
      case inventoryLevelChanged.type: {
        const { variantId } = inventoryLevelChanged.data.parse(event.data);
        await this.#membership.stockChanged(uuidOf(ID_PREFIXES.variant, variantId));
        return;
      }
      case collectionCreated.type:
      case collectionUpdated.type: {
        const { collectionId } = collectionUpdated.data.parse(event.data);
        await this.#membership.collectionChanged(uuidOf(ID_PREFIXES.collection, collectionId));
        return;
      }
      default:
        throw new UnrecoverableError(`catalog.collection_membership does not handle ${event.type}`);
    }
  }
}
