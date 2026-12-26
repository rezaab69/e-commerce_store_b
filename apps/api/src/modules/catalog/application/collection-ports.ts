// What the collection use cases need (engineering standards §4): their repository in the open unit
// of work, the media library, the sanitizer, the outbox and, in the worker, the stock of variants
// (from the inventory module, through `CollectionStockRegistry`).
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type {
  CollectionKind,
  CollectionRule,
  CollectionSortOrder,
  RulesMatch,
} from '../domain/collection-rules.ts';
import type { CatalogMedia, MovedListener, ProductStatus } from './ports.ts';

/** A collection's own fields, as the use cases store them. */
export interface CollectionState {
  readonly title: string;
  readonly handle: string;
  readonly descriptionHtml: string;
  readonly kind: CollectionKind;
  readonly rules: readonly CollectionRule[];
  readonly rulesMatch: RulesMatch;
  readonly sortOrder: CollectionSortOrder;
  readonly imageMediaId: Uuid | null;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  /** The alternate template it is shown with (THM-010); null for the usual one. */
  readonly templateSuffix: string | null;
  readonly publishedAt: Date | null;
  /** Moves when the rules or how they combine change. */
  readonly rulesRevision: number;
}

export interface CollectionRecord extends CollectionState {
  readonly id: Uuid;
  readonly version: number;
  /** The rules revision the matched products follow. */
  readonly membershipRevision: number;
  /** Its products that are not deleted. */
  readonly productsCount: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** What an event names of a collection. */
export interface CollectionRef {
  readonly id: Uuid;
  readonly handle: string;
  readonly kind: CollectionKind;
}

export interface CollectionListQuery {
  /** Rows to fetch: the page and one more. */
  readonly limit: number;
  readonly sort: {
    readonly field: 'updatedAt' | 'createdAt' | 'title';
    readonly direction: 'asc' | 'desc';
  };
  readonly after: { readonly value: Date | string; readonly id: Uuid } | null;
  readonly search: string | null;
  readonly kind: CollectionKind | null;
  /** Only these collections: a picker showing what was chosen. */
  readonly ids?: readonly Uuid[] | undefined;
}

/** A product of a collection, with the value it sorts by. */
export interface CollectionProductRecord {
  readonly id: Uuid;
  readonly title: string;
  readonly handle: string;
  readonly status: ProductStatus;
  readonly position: number | null;
  /** By the collection's sort order: position, title, creation (ISO 8601) or lowest price. */
  readonly sortValue: number | string;
}

export interface CollectionProductsQuery {
  readonly collectionId: Uuid;
  readonly sortOrder: CollectionSortOrder;
  readonly after: { readonly value: number | string; readonly id: Uuid } | null;
  readonly limit: number;
  /** Only active products, as shoppers see the collection. */
  readonly activeOnly?: boolean;
}

/** An automated collection as matching needs it. */
export interface MatchingCollection extends CollectionRef {
  readonly rules: readonly CollectionRule[];
  readonly rulesMatch: RulesMatch;
  readonly rulesRevision: number;
  readonly membershipRevision: number;
}

/** A product as rules read it, without stock. */
export interface ProductSubject {
  readonly id: Uuid;
  readonly title: string;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly variants: readonly {
    readonly id: Uuid;
    readonly priceAmount: number;
    readonly tracked: boolean;
  }[];
}

export type CollectionSaveOutcome = 'saved' | 'version_conflict' | 'handle_taken';

export interface CollectionRepository {
  find(id: Uuid): Promise<CollectionRecord | null>;
  list(query: CollectionListQuery): Promise<readonly CollectionRecord[]>;
  /** Whether another collection has the handle, case aside. */
  handleTaken(handle: string, except: Uuid | null): Promise<boolean>;
  /** The handles that are `base` or `base-<number>`, case aside. */
  handlesLike(base: string): Promise<readonly string[]>;
  insert(id: Uuid, state: CollectionState, now: Date): Promise<'saved' | 'handle_taken'>;
  /** Replaces the collection's state while it has `expectedVersion`, and moves its version. */
  save(
    id: Uuid,
    expectedVersion: number,
    state: CollectionState,
    now: Date,
  ): Promise<CollectionSaveOutcome>;
  /** Deletes it with its memberships; false when not at `expectedVersion`. */
  delete(id: Uuid, expectedVersion: number): Promise<boolean>;
  /** Replaces a manual collection's products, in order, and moves its version. */
  setProducts(
    id: Uuid,
    expectedVersion: number,
    productIds: readonly Uuid[],
    now: Date,
  ): Promise<boolean>;
  /** The products among `ids` that are not deleted. */
  liveProducts(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>>;
  /** Its products that are not deleted, in the sort order, after `after`. */
  products(query: CollectionProductsQuery): Promise<readonly CollectionProductRecord[]>;
  /** How many collections show the image. */
  imageUses(mediaId: Uuid): Promise<number>;
  /** Removes the image from the collections showing it, moving their versions. */
  releaseImage(mediaId: Uuid, now: Date): Promise<readonly CollectionRef[]>;

  // Matching automated collections (CAT-005), in the worker.
  /** The automated collections, locked against a rebuild until the unit ends (`FOR SHARE`). */
  matchingCollections(): Promise<readonly MatchingCollection[]>;
  /** One automated collection, locked for its rebuild (`FOR UPDATE`); `null` if none. */
  lockForRebuild(id: Uuid): Promise<MatchingCollection | null>;
  /** A product that is not deleted, locked while it is matched (`FOR UPDATE`). */
  lockSubject(productId: Uuid): Promise<ProductSubject | null>;
  /** Products that are not deleted, by identifier, after `after`. */
  subjects(after: Uuid | null, limit: number): Promise<readonly ProductSubject[]>;
  /** The product of a variant, removed or not. */
  productOfVariant(variantId: Uuid): Promise<Uuid | null>;
  /** The collections whose rules matched the product. */
  matchedCollectionsOf(productId: Uuid): Promise<ReadonlySet<Uuid>>;
  /** The products the collection's rules matched. */
  matchedProducts(collectionId: Uuid): Promise<ReadonlySet<Uuid>>;
  addMatches(collectionId: Uuid, productIds: readonly Uuid[], now: Date): Promise<void>;
  removeMatches(collectionId: Uuid, productIds: readonly Uuid[]): Promise<void>;
  /** Takes a product out of every collection; the collections it left. */
  removeProduct(productId: Uuid): Promise<readonly CollectionRef[]>;
  /** Records that the matched products follow `revision` of the rules. */
  markMatched(collectionId: Uuid, revision: number): Promise<void>;
  /** Marks every automated collection for a rebuild; those marked. */
  markAllStale(): Promise<readonly CollectionRef[]>;
}

/** What tracked variants have available, summed over locations (the inventory module's). */
export interface CollectionStock {
  availableOf(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, number>>;
}

export type CollectionEventKind = 'created' | 'updated' | 'deleted';

/** Records `collection.*` events in the outbox, in the current unit (API design §11.2). */
export interface CollectionEvents {
  record(kind: CollectionEventKind, collection: CollectionRef, occurredAt: Date): Promise<void>;
}

export interface CollectionDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The repository of the open unit's store; outside a unit it throws. */
  readonly collections: () => CollectionRepository;
  readonly media: CatalogMedia;
  readonly richText: { sanitize(html: string): string };
  readonly events: CollectionEvents;
  /** Hears of addresses that changed, in the unit of the change (CNT-004). */
  readonly moved: MovedListener;
  readonly stock: CollectionStock;
}
