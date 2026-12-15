// What the search module needs (system architecture §11, §13): the engine behind the
// `SearchEngine` port, its own queue of changes, and read access to the catalog, the stock and the
// media library through those modules' exports. Reads run in a unit of work of one store; the
// engine is called between units, never inside one.
import type { Uuid } from '@sb/core';

import type { IndexSettings } from '../domain/index-settings.ts';
import type { ProductDocument } from '../domain/product-document.ts';
import type { ProductSearchFilter } from '../domain/search-filter.ts';

export interface ProductSearchQuery {
  readonly q: string;
  readonly filter: ProductSearchFilter;
  /** For example `price_min:asc`; attributes of the index's sortable set only. */
  readonly sort?: readonly string[];
  readonly limit: number;
  readonly offset: number;
}

export interface ProductSearchResult {
  readonly hits: readonly ProductDocument[];
  /** An estimate past the engine's exact limit. */
  readonly total: number;
}

export interface FacetRequest {
  /** The words of a search whose results are counted; all documents that match without. */
  readonly q?: string;
  readonly filter: ProductSearchFilter;
  /** Attributes of the index's filterable set. */
  readonly facets: readonly string[];
}

export interface FacetCounts {
  /** By attribute, then by value, the most frequent first. */
  readonly counts: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** The lowest and highest value of numeric attributes. */
  readonly ranges: Readonly<Record<string, { readonly min: number; readonly max: number }>>;
}

/**
 * The search engine (ADR-010). Every read of documents names its store, and the adapter puts the
 * store first in the filter; writes wait until the engine has applied them, and throw when it
 * could not.
 */
export interface SearchEngine {
  /** Creates the index when it is missing and applies `settings` when they differ. */
  ensureIndex(index: string, settings: IndexSettings): Promise<void>;
  upsert(index: string, documents: readonly ProductDocument[]): Promise<void>;
  remove(index: string, ids: readonly string[]): Promise<void>;
  /** A page of the identifiers of the store's documents that match `filter`. */
  documentIds(
    index: string,
    storeId: Uuid,
    filter: ProductSearchFilter,
    page: {
      readonly offset: number;
      readonly limit: number;
      /** As in `ProductSearchQuery`; the engine's own order without one. */
      readonly sort?: readonly string[];
    },
  ): Promise<readonly string[]>;
  /** For each request: how often each value of `facets` occurs among the documents it matches. */
  facets(
    index: string,
    storeId: Uuid,
    requests: readonly FacetRequest[],
  ): Promise<readonly FacetCounts[]>;
  count(index: string, storeId: Uuid): Promise<number>;
  search(index: string, storeId: Uuid, query: ProductSearchQuery): Promise<ProductSearchResult>;
  /** As `search`, with the identifiers of the hits only. */
  searchIds(
    index: string,
    storeId: Uuid,
    query: ProductSearchQuery,
  ): Promise<{ readonly ids: readonly string[]; readonly total: number }>;
  /** The names of the indexes that start with `prefix`. */
  indexNames(prefix: string): Promise<readonly string[]>;
  /** Swaps the documents and settings of two indexes at once. */
  swap(a: string, b: string): Promise<void>;
  drop(index: string): Promise<void>;
}

export type QueueTargetKind = 'product' | 'collection';

export interface QueueEntry {
  readonly kind: QueueTargetKind;
  readonly targetId: Uuid;
  readonly revision: number;
}

/** The store's changes not yet indexed (`tenant.search_index_queue`). */
export interface IndexQueue {
  /** Records the change, or moves the revision of one already recorded. */
  enqueue(kind: QueueTargetKind, targetId: Uuid, at: Date): Promise<void>;
  oldest(limit: number): Promise<readonly QueueEntry[]>;
  /** Removes the entries still at the revision read; a later change stays. */
  remove(entries: readonly QueueEntry[]): Promise<void>;
  count(): Promise<number>;
}

/** A live product as the catalog gives it (`CatalogProducts`). */
export interface CatalogSnapshot {
  readonly id: Uuid;
  readonly title: string;
  readonly handle: string;
  readonly status: 'draft' | 'active' | 'archived';
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly options: readonly { readonly name: string; readonly values: readonly string[] }[];
  readonly variants: readonly { readonly id: Uuid; readonly priceAmount: number }[];
  readonly mediaIds: readonly Uuid[];
  readonly collectionIds: readonly Uuid[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly publishedAt: Date | null;
}

/** The catalog module's `CatalogProducts`. */
interface SearchCatalog {
  snapshots(ids: readonly Uuid[]): Promise<readonly CatalogSnapshot[]>;
  idsAfter(after: Uuid | null, limit: number): Promise<readonly Uuid[]>;
  liveIds(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>>;
  idsInCollection(collectionId: Uuid): Promise<readonly Uuid[]>;
  productOfVariant(variantId: Uuid): Promise<Uuid | null>;
  count(): Promise<number>;
}

/** The inventory module's `InventoryAvailability`. */
interface SearchAvailability {
  forSale(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, boolean>>;
}

/** The media module's `MediaAccess`, as far as images go. */
interface SearchImages {
  views(ids: readonly Uuid[]): Promise<
    ReadonlyMap<
      Uuid,
      {
        readonly id: Uuid;
        readonly alt: string | null;
        readonly width: number | null;
        readonly height: number | null;
        readonly image: { readonly thumbnailUrl: string } | null;
      }
    >
  >;
}

/**
 * The index a full reindex is building, which every write also goes to until the swap; null when
 * none is under way.
 */
export interface ReindexTarget {
  current(): Promise<string | null>;
  set(index: string): Promise<void>;
  clear(): Promise<void>;
}

/** Asks the worker to index a store's queued changes soon; repeated asks before it runs are one. */
export interface SyncRequests {
  request(storeId: Uuid): Promise<void>;
}

/** Runs `fn` in a unit of work of the job's store, committed when it ends. */
export type InStore = <T>(fn: () => Promise<T>) => Promise<T>;

export interface SearchDependencies {
  readonly clock: { now(): Date };
  readonly engine: SearchEngine;
  /** The repository of the open unit's store; outside a unit it throws. */
  readonly queue: () => IndexQueue;
  readonly catalog: SearchCatalog;
  readonly availability: SearchAvailability;
  readonly images: SearchImages;
  readonly target: ReindexTarget;
  readonly syncs: SyncRequests;
  /** `<prefix>_products`, and the prefix of the indexes a full reindex builds. */
  readonly productIndex: string;
}
