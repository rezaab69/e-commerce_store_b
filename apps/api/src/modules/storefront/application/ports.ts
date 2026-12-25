// What the storefront module's use cases need (P3-WP3): its own publishable keys, and the reads of
// the modules below it, through what their `index.ts` exports. The catalog and the themes module
// decide what shoppers may see; this module only puts their answers together.
import type { StoreProfile } from '../../../runtime/tenant/storefront-context.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { CacheTag } from '@sb/contracts';
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';

import type { StorefrontCatalog } from '../../catalog/index.ts';
import type { InventoryAvailability } from '../../inventory/index.ts';
import type { MediaAccess } from '../../media/index.ts';
import type { Metafields } from '../../metafields/index.ts';
import type { Reviews } from '../../reviews/index.ts';
import type { ProductFiltering } from '../../search/index.ts';

export interface PublishableKeyRecord {
  readonly id: Uuid;
  readonly storeId: Uuid;
  readonly name: string;
  readonly key: string;
  readonly allowedOrigins: readonly string[];
  readonly createdAt: Date;
}

/** `platform.publishable_keys`, in the store's open unit of work. */
export interface PublishableKeyRepository {
  /** Serializes the creation of the store's keys until the unit ends. */
  lock(storeId: Uuid): Promise<void>;
  /** Oldest first. */
  list(storeId: Uuid): Promise<readonly PublishableKeyRecord[]>;
  insert(key: PublishableKeyRecord): Promise<void>;
  /** The key that was deleted, or `null` when the store has none with this identifier. */
  delete(storeId: Uuid, id: Uuid): Promise<PublishableKeyRecord | null>;
}

export interface PublishableKeyDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly keys: PublishableKeyRepository;
  /** A new random key, `pk_…`. */
  readonly createKey: () => string;
  /** Tells every process that the key is gone, once the unit has committed. */
  readonly forget: (key: string) => Promise<void>;
}

/** Runs `fn` in a unit of work of the request's store. */
type InStore = <T>(context: StoreContext, fn: () => Promise<T>) => Promise<T>;

export interface StorefrontCatalogDependencies {
  readonly inStore: InStore;
  readonly catalog: Omit<StorefrontCatalog, 'cartVariants' | 'feedProducts'>;
  readonly availability: Pick<InventoryAvailability, 'forSale'>;
  readonly media: Pick<MediaAccess, 'views'>;
  readonly metafields: Pick<Metafields, 'shown'>;
  readonly reviews: Pick<Reviews, 'published' | 'ratingsOf'>;
  readonly filtering: Pick<ProductFiltering, 'matching' | 'facets' | 'search' | 'suggest'>;
  /** Reports that the search engine did not answer. */
  readonly onEngineFailure: (error: unknown) => void;
}

/** Where stores are found; outside any unit of work, since no store is known yet. */
export interface StoreLookup {
  profile(storeId: Uuid): Promise<StoreProfile | null>;
  storeAt(hostname: string): Promise<Uuid | null>;
}

/** The publishable keys as requests present them. */
export interface KeyLookup {
  /** Without asking the database: `undefined` for a key this process has not seen lately. */
  known(key: string): PublishableKeyRecord | undefined;
  find(key: string): Promise<PublishableKeyRecord | null>;
}

export type Outcome<T> = Promise<Result<T, AppError>>;

/** Marks cache tags invalidated in the storefront's shared cache (storefront §8; P3.9.3). */
export interface TagInvalidator {
  invalidate(tags: readonly CacheTag[]): Promise<void>;
}

/**
 * The CDN in front of the storefront (system architecture §13): it keeps a store's pages under the
 * store's tag and purges them by tag. An adapter must not resolve before the purge was accepted.
 */
export interface CdnProvider {
  purge(tags: readonly CacheTag[]): Promise<void>;
}
