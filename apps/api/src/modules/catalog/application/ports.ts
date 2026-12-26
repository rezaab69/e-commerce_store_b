// What the catalog's use cases need (engineering standards §4): its repository, the media library,
// the rich-text sanitizer, the event outbox and the store's product limit. Adapters live in
// infrastructure/; the tests use in-memory ones (test-support/testbed.ts).
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';

import type { OptionSpec } from '../domain/variant-matrix.ts';
import type { VariantListener } from './variant-listeners.ts';

export type ProductStatus = 'draft' | 'active' | 'archived';
export type InventoryPolicy = 'deny' | 'continue';

/** A variant's own fields: what the merchant sets. */
export interface VariantFields {
  readonly sku: string | null;
  readonly barcode: string | null;
  readonly priceAmount: number;
  readonly compareAtAmount: number | null;
  readonly costAmount: number | null;
  readonly taxable: boolean;
  readonly requiresShipping: boolean;
  readonly weightGrams: number | null;
  readonly inventoryTracked: boolean;
  readonly inventoryPolicy: InventoryPolicy;
  readonly lowStockThreshold: number | null;
  readonly mediaId: Uuid | null;
}

export interface VariantRecord extends VariantFields {
  readonly id: Uuid;
  readonly title: string;
  readonly optionValues: readonly string[];
  readonly position: number;
}

/** A product's own fields, without its options, variants and media. */
interface ProductFields {
  readonly title: string;
  readonly handle: string;
  readonly descriptionHtml: string;
  readonly status: ProductStatus;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  /** The alternate template it is shown with (THM-010); null for the usual one. */
  readonly templateSuffix: string | null;
  readonly publishedAt: Date | null;
  /** When a draft becomes active by itself (CAT-012); null for not. */
  readonly publishAt: Date | null;
}

/** A product as the use cases want it stored: every part of it. */
export interface ProductState extends ProductFields {
  readonly options: readonly OptionSpec[];
  /** In order; their positions follow it. */
  readonly variants: readonly VariantRecord[];
  /** In order; the first is featured. */
  readonly mediaIds: readonly Uuid[];
}

export interface ProductRecord extends ProductState {
  readonly id: Uuid;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** A product as lists show it: its fields and options, and a digest of its variants and media. */
export interface ProductSummaryRecord extends ProductFields {
  readonly id: Uuid;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly options: readonly OptionSpec[];
  readonly variantCount: number;
  readonly minPriceAmount: number;
  readonly maxPriceAmount: number;
  readonly featuredMediaId: Uuid | null;
}

type ProductSortField = 'updatedAt' | 'createdAt' | 'title';

export interface ProductListQuery {
  /** Rows to fetch: the page and one more. */
  readonly limit: number;
  readonly sort: { readonly field: ProductSortField; readonly direction: 'asc' | 'desc' };
  /** The position after which the page starts: the sort value, then the identifier. */
  readonly after: { readonly value: Date | string; readonly id: Uuid } | null;
  /** Part of the title or of a SKU. */
  readonly search: string | null;
  readonly status: ProductStatus | null;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tag: string | null;
  /** Products of this collection. */
  readonly collectionId: Uuid | null;
  /**
   * `in_stock`: some live tracked variant has stock available over all locations;
   * `out_of_stock`: it has live tracked variants, and none has. Untracked variants count for neither.
   */
  readonly stock: 'in_stock' | 'out_of_stock' | null;
  /** Only these products: a picker showing what was chosen. */
  readonly ids?: readonly Uuid[] | undefined;
}

/** A product whose references to a deleted image were removed. */
export interface ReleasedProduct {
  readonly id: Uuid;
  readonly handle: string;
  readonly status: ProductStatus;
}

export type SaveOutcome = 'saved' | 'version_conflict' | 'handle_taken';

export interface ProductRepository {
  find(id: Uuid): Promise<ProductRecord | null>;
  list(query: ProductListQuery): Promise<readonly ProductSummaryRecord[]>;
  /** The variants of each product, in order. */
  variantsOf(productIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, readonly VariantRecord[]>>;
  /** The media of each product, in order. */
  mediaOf(productIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, readonly Uuid[]>>;
  /** The product not deleted that has the handle, case aside. */
  idOfHandle(handle: string): Promise<Uuid | null>;
  /** Whether a product that is not deleted has the handle, case aside, other than `except`. */
  handleTaken(handle: string, except: Uuid | null): Promise<boolean>;
  /** The handles that are `base` or `base-<number>`, case aside, of products not deleted. */
  handlesLike(base: string): Promise<readonly string[]>;
  /** The drafts whose time to be published has come, the earliest first. */
  dueToPublish(now: Date, limit: number): Promise<readonly Uuid[]>;
  /** How many products the store has, deleted ones aside. */
  count(): Promise<number>;
  /** `handle_taken` when another product took the handle meanwhile. */
  insert(id: Uuid, state: ProductState, now: Date): Promise<'saved' | 'handle_taken'>;
  /** Replaces the product's state while it has `expectedVersion`, and moves its version. */
  save(id: Uuid, expectedVersion: number, state: ProductState, now: Date): Promise<SaveOutcome>;
  /** Removes the product and its variants from the catalog; false when not at `expectedVersion`. */
  softDelete(id: Uuid, expectedVersion: number, now: Date): Promise<boolean>;
  /** How many products not deleted show the media. */
  mediaUses(mediaId: Uuid): Promise<number>;
  /** Removes the media from every product and variant; the products changed, versions moved. */
  releaseMedia(mediaId: Uuid, now: Date): Promise<readonly ReleasedProduct[]>;
}

/** An image of the media library, as a product shows it. */
export interface CatalogImage {
  readonly id: Uuid;
  readonly alt: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly image: {
    readonly thumbnailUrl: string;
    readonly sizes: readonly { readonly width: number; readonly url: string }[];
  } | null;
}

/** The media library, through the media module's `MediaAccess`. */
export interface CatalogMedia {
  /** The ready images among `ids`, locked against deletion until the unit ends. */
  usableImages(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, CatalogImage>>;
  /** The media of `ids` that still exists. */
  images(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, CatalogImage>>;
}

interface RichTextSanitizer {
  sanitize(html: string): string;
}

export type ProductEventKind = 'created' | 'updated' | 'deleted';

/** Records `product.*` events in the outbox, in the current unit (API design §11.2). */
export interface ProductEvents {
  record(
    kind: ProductEventKind,
    product: { readonly id: Uuid; readonly handle: string; readonly status: ProductStatus },
    occurredAt: Date,
  ): Promise<void>;
}

/** The store's plan: whether it may have `adding` more products (`products.max`). */
export interface ProductLimits {
  allowsMore(storeId: Uuid, products: number, adding: number): Promise<Result<void, AppError>>;
}

/** Paths before and after a handle changed, such as `/products/lamp`. */
export type MovedListener = (
  moves: readonly { readonly from: string; readonly to: string }[],
) => Promise<void>;

export interface CatalogDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The repository of the open unit's store; outside a unit it throws. */
  readonly products: () => ProductRepository;
  readonly media: CatalogMedia;
  readonly richText: RichTextSanitizer;
  readonly events: ProductEvents;
  readonly limits: ProductLimits;
  /** Hears of addresses that changed, in the unit of the change (CNT-004). */
  readonly moved: MovedListener;
  /** Other modules that keep something per variant (`VariantListenerRegistry`). */
  readonly variantListeners: VariantListener;
  /** The most variants a product may have (CAT-002): 100 unless configured. */
  readonly maxVariants: number;
}
