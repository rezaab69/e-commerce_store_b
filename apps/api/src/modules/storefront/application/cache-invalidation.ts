// What a domain event invalidates in the storefront's caches (storefront §8; P3.9.3). Each event
// names the tags of what it changed; the storefront's shared cache drops every answer that carries
// one of them, and the CDN, which keeps a store's pages under the store's tag only, purges that.
import {
  appExtensionsChanged,
  appInstalled,
  appUninstalled,
  articleChanged,
  blogChanged,
  type CacheTag,
  cacheTags,
  collectionCreated,
  collectionDeleted,
  collectionUpdated,
  domainPrimaryChanged,
  domainRemoved,
  domainVerified,
  type EventDefinition,
  type EventEnvelope,
  inventoryLevelChanged,
  menuCreated,
  menuDeleted,
  menuUpdated,
  metafieldDefinitionChanged,
  metafieldsChanged,
  pageCreated,
  pageDeleted,
  pageUpdated,
  policyUpdated,
  productCreated,
  productDeleted,
  productUpdated,
  redirectsChanged,
  reviewChanged,
  storeStatusChanged,
  storeUpdated,
  subscriptionChanged,
  themePublished,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

/**
 * The events that change what shoppers see. `store.created` is not among them: nothing of a store
 * is cached before it exists.
 */
export const INVALIDATING_EVENTS: readonly EventDefinition[] = Object.freeze([
  storeUpdated,
  subscriptionChanged,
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
  pageCreated,
  pageUpdated,
  pageDeleted,
  blogChanged,
  articleChanged,
  redirectsChanged,
  domainVerified,
  domainRemoved,
  domainPrimaryChanged,
  metafieldsChanged,
  metafieldDefinitionChanged,
  reviewChanged,
  // Their blocks, windows and pixels (ADR-030).
  appInstalled,
  appUninstalled,
  appExtensionsChanged,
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

/** A variant is shown with its product. One that is gone left it, and that announced itself. */
async function tagsOfVariant(
  variantId: string,
  productsOfVariants: InvalidationDependencies['productsOfVariants'],
): Promise<CacheTag[]> {
  const decoded = decodeTypeId(ID_PREFIXES.variant, variantId);
  if (!decoded.ok) throw new InvalidationRefused(`${variantId} is not a variant identifier`);
  const product = (await productsOfVariants([decoded.value])).get(decoded.value);
  return product === undefined
    ? []
    : [cacheTags.product(encodeTypeId(ID_PREFIXES.product, product))];
}

async function tagsOf(
  event: EventEnvelope,
  storeTag: CacheTag,
  productsOfVariants: InvalidationDependencies['productsOfVariants'],
): Promise<CacheTag[]> {
  switch (event.type) {
    case storeUpdated.type:
    case subscriptionChanged.type:
    case storeStatusChanged.type:
    case policyUpdated.type:
    case metafieldDefinitionChanged.type:
    case appInstalled.type:
    case appUninstalled.type:
    case appExtensionsChanged.type:
      // The plan decides whether the platform's badge is shown. A policy too: every page and the checkout link to those that are written. A field of the
      // merchant's own can be of any product.
      return [storeTag];
    case productCreated.type:
    case productUpdated.type:
    case productDeleted.type: {
      const { productId } = productDeleted.data.pick({ productId: true }).parse(event.data);
      return [cacheTags.product(productId)];
    }
    case reviewChanged.type:
      return [cacheTags.product(reviewChanged.data.parse(event.data).productId)];
    case metafieldsChanged.type: {
      const { ownerType, ownerId } = metafieldsChanged.data.parse(event.data);
      if (ownerType === 'product') return [cacheTags.product(ownerId)];
      if (ownerType === 'collection') return [cacheTags.collection(ownerId)];
      return tagsOfVariant(ownerId, productsOfVariants);
    }
    case inventoryLevelChanged.type:
      return tagsOfVariant(
        inventoryLevelChanged.data.parse(event.data).variantId,
        productsOfVariants,
      );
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
    case pageCreated.type:
    case pageUpdated.type:
    case pageDeleted.type:
      return [cacheTags.page(pageUpdated.data.parse(event.data).pageId)];
    case blogChanged.type:
      return [cacheTags.blog(blogChanged.data.parse(event.data).blogId)];
    case articleChanged.type: {
      const { articleId, blogId } = articleChanged.data.parse(event.data);
      // The blog's lists too: one that is published joins them.
      return [cacheTags.article(articleId), cacheTags.blog(blogId)];
    }
    case redirectsChanged.type:
      return [cacheTags.redirects(redirectsChanged.data.parse(event.data).storeId)];
    case domainVerified.type:
    case domainRemoved.type:
    case domainPrimaryChanged.type:
      // Every page names the primary domain in its canonical address.
      return [storeTag, cacheTags.host(domainVerified.data.parse(event.data).hostname)];
    default:
      throw new InvalidationRefused(`${event.type} does not invalidate the storefront's cache`);
  }
}
