// What a domain event invalidates in the storefront's caches (storefront §8; P3.9.3). Each event
// names the tags of what it changed; the storefront's shared cache drops every answer that carries
// one of them, and the CDN, which keeps a store's pages under the store's tag only, purges that.
import {
  type CacheTag,
  cacheTags,
  collectionCreated,
  collectionDeleted,
  collectionUpdated,
  type EventDefinition,
  type EventEnvelope,
  inventoryLevelChanged,
  menuCreated,
  menuDeleted,
  menuUpdated,
  policyUpdated,
  productCreated,
  productDeleted,
  productUpdated,
  storeStatusChanged,
  storeUpdated,
  themePublished,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

/**
 * The events that change what shoppers see. `store.created` is not among them: nothing of a store
 * is cached before it exists. Pages and articles join with their events in P5.
 */
export const INVALIDATING_EVENTS: readonly EventDefinition[] = Object.freeze([
  storeUpdated,
  storeStatusChanged,
  productCreated,
  productUpdated,
  productDeleted,
  inventoryLevelChanged,
  collectionCreated,
  collectionUpdated,
  collectionDeleted,
  themePublished,
  menuCreated,
  menuUpdated,
  menuDeleted,
  policyUpdated,
]);

export interface Invalidation {
  /** The tags whose cached answers are dropped. */
  readonly tags: readonly CacheTag[];
  /** The tag the CDN keeps the store's pages under. */
  readonly storeTag: CacheTag;
}

export interface InvalidationDependencies {
  /** The product of each live variant among `variantIds`, in the event's unit of work. */
  readonly productsOfVariants: (variantIds: readonly Uuid[]) => Promise<ReadonlyMap<Uuid, Uuid>>;
}

/** An event this code cannot handle: a defect of the producer or of the registration. */
export class InvalidationRefused extends Error {
  override readonly name = 'InvalidationRefused';
}

/** The tags `event` invalidates, or `null` when it changed nothing shoppers could have seen. */
export async function invalidationOf(
  event: EventEnvelope,
  { productsOfVariants }: InvalidationDependencies,
): Promise<Invalidation | null> {
  if (event.storeId === null) {
    throw new InvalidationRefused(`${event.type} ${event.id} concerns no store`);
  }
  const storeTag = cacheTags.store(event.storeId);
  const tags = await tagsOf(event, storeTag, productsOfVariants);
  return tags.length === 0 ? null : { tags, storeTag };
}

async function tagsOf(
  event: EventEnvelope,
  storeTag: CacheTag,
  productsOfVariants: InvalidationDependencies['productsOfVariants'],
): Promise<CacheTag[]> {
  switch (event.type) {
    case storeUpdated.type:
    case storeStatusChanged.type:
    case policyUpdated.type:
      // A policy too: every page and the checkout link to those that are written.
      return [storeTag];
    case productCreated.type:
    case productUpdated.type:
    case productDeleted.type: {
      const { productId } = productDeleted.data.pick({ productId: true }).parse(event.data);
      return [cacheTags.product(productId)];
    }
    case inventoryLevelChanged.type: {
      const { variantId } = inventoryLevelChanged.data.parse(event.data);
      const decoded = decodeTypeId(ID_PREFIXES.variant, variantId);
      if (!decoded.ok) throw new InvalidationRefused(`${variantId} is not a variant identifier`);
      const product = (await productsOfVariants([decoded.value])).get(decoded.value);
      // A variant that is gone left its product, which announced that change itself.
      return product === undefined
        ? []
        : [cacheTags.product(encodeTypeId(ID_PREFIXES.product, product))];
    }
    case collectionCreated.type:
    case collectionUpdated.type:
    case collectionDeleted.type: {
      const { collectionId } = collectionUpdated.data.parse(event.data);
      return [cacheTags.collection(collectionId)];
    }
    case themePublished.type: {
      const { themeInstanceId, previousThemeInstanceId } = themePublished.data.parse(event.data);
      // The store's answer named the theme it replaced: that answer goes too.
      return previousThemeInstanceId === null
        ? [cacheTags.theme(themeInstanceId)]
        : [cacheTags.theme(themeInstanceId), cacheTags.theme(previousThemeInstanceId)];
    }
    case menuCreated.type:
    case menuUpdated.type:
    case menuDeleted.type: {
      const { menuId } = menuUpdated.data.parse(event.data);
      return [cacheTags.menu(menuId)];
    }
    default:
      throw new InvalidationRefused(`${event.type} does not invalidate the storefront's cache`);
  }
}
