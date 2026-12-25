// The catalog's products as other modules read them (P2-WP5): one snapshot per live product, with
// its options, live variants, media and collections, for the search index. Read in the open unit
// of work, through a tenant repository, so the store filter and row-level security apply. Never a
// write: the catalog alone changes its tables.
import type { Uuid } from '@sb/core';
import {
  collectionProducts,
  collections,
  productMedia,
  productOptions,
  products,
  productVariants,
} from '@sb/db';
import { and, asc, count, eq, gt, inArray, isNull } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';

export interface ProductSnapshot {
  readonly id: Uuid;
  readonly title: string;
  readonly handle: string;
  readonly status: 'draft' | 'active' | 'archived';
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly options: readonly { readonly name: string; readonly values: readonly string[] }[];
  /** Live variants in position order. */
  readonly variants: readonly {
    readonly id: Uuid;
    readonly priceAmount: number;
  }[];
  /** Its media in position order. */
  readonly mediaIds: readonly Uuid[];
  /** The collections it is in, manual and automated. */
  readonly collectionIds: readonly Uuid[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly publishedAt: Date | null;
}

function grouped<T extends { readonly productId: string }>(rows: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) map.set(row.productId, [...(map.get(row.productId) ?? []), row]);
  return map;
}

interface ProductCollection {
  readonly productId: Uuid;
  readonly collectionId: Uuid;
  readonly title: string;
}

class ProductReader extends TenantRepository {
  #live(...conditions: Parameters<typeof and>) {
    return and(this.ofStore(products.storeId), isNull(products.deletedAt), ...conditions);
  }

  async snapshots(ids: readonly Uuid[]): Promise<readonly ProductSnapshot[]> {
    if (ids.length === 0) return [];
    const rows = await this.tx
      .select()
      .from(products)
      .where(this.#live(inArray(products.id, [...ids])))
      .orderBy(asc(products.id));
    if (rows.length === 0) return [];
    const found = rows.map(({ id }) => id);
    // One after the other: a transaction is one connection, which runs one query at a time.
    const options = await this.tx
      .select({
        productId: productOptions.productId,
        name: productOptions.name,
        values: productOptions.values,
      })
      .from(productOptions)
      .where(and(this.ofStore(productOptions.storeId), inArray(productOptions.productId, found)))
      .orderBy(asc(productOptions.position));
    const variants = await this.tx
      .select({
        productId: productVariants.productId,
        id: productVariants.id,
        priceAmount: productVariants.priceAmount,
      })
      .from(productVariants)
      .where(
        and(
          this.ofStore(productVariants.storeId),
          inArray(productVariants.productId, found),
          isNull(productVariants.deletedAt),
        ),
      )
      .orderBy(asc(productVariants.position));
    const media = await this.tx
      .select({ productId: productMedia.productId, mediaId: productMedia.mediaId })
      .from(productMedia)
      .where(and(this.ofStore(productMedia.storeId), inArray(productMedia.productId, found)))
      .orderBy(asc(productMedia.position));
    const memberships = await this.tx
      .select({
        productId: collectionProducts.productId,
        collectionId: collectionProducts.collectionId,
      })
      .from(collectionProducts)
      .where(
        and(this.ofStore(collectionProducts.storeId), inArray(collectionProducts.productId, found)),
      )
      .orderBy(asc(collectionProducts.collectionId));
    const [optionsOf, variantsOf, mediaOf, collectionsOf] = [
      grouped(options),
      grouped(variants),
      grouped(media),
      grouped(memberships),
    ];
    return rows.map((row) => ({
      id: row.id as Uuid,
      title: row.title,
      handle: row.handle,
      status: row.status,
      vendor: row.vendor,
      productType: row.productType,
      tags: row.tags,
      options: (optionsOf.get(row.id) ?? []).map(({ name, values }) => ({ name, values })),
      variants: (variantsOf.get(row.id) ?? []).map(({ id, priceAmount }) => ({
        id: id as Uuid,
        priceAmount,
      })),
      mediaIds: (mediaOf.get(row.id) ?? []).map(({ mediaId }) => mediaId as Uuid),
      collectionIds: (collectionsOf.get(row.id) ?? []).map(
        ({ collectionId }) => collectionId as Uuid,
      ),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      publishedAt: row.publishedAt,
    }));
  }

  async idsAfter(after: Uuid | null, limit: number): Promise<readonly Uuid[]> {
    const rows = await this.tx
      .select({ id: products.id })
      .from(products)
      .where(this.#live(after === null ? undefined : gt(products.id, after)))
      .orderBy(asc(products.id))
      .limit(limit);
    return rows.map(({ id }) => id as Uuid);
  }

  async liveIds(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>> {
    if (ids.length === 0) return new Set();
    const rows = await this.tx
      .select({ id: products.id })
      .from(products)
      .where(this.#live(inArray(products.id, [...ids])));
    return new Set(rows.map(({ id }) => id as Uuid));
  }

  async idsInCollection(collectionId: Uuid): Promise<readonly Uuid[]> {
    const rows = await this.tx
      .select({ id: collectionProducts.productId })
      .from(collectionProducts)
      .where(
        and(
          this.ofStore(collectionProducts.storeId),
          eq(collectionProducts.collectionId, collectionId),
        ),
      )
      .orderBy(asc(collectionProducts.productId));
    return rows.map(({ id }) => id as Uuid);
  }

  async titles(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.tx
      .select({ id: products.id, title: products.title })
      .from(products)
      .where(this.#live(inArray(products.id, [...ids])));
    return new Map(rows.map(({ id, title }) => [id as Uuid, title]));
  }

  async collectionTitles(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.tx
      .select({ id: collections.id, title: collections.title })
      .from(collections)
      .where(and(this.ofStore(collections.storeId), inArray(collections.id, [...ids])));
    return new Map(rows.map(({ id, title }) => [id as Uuid, title]));
  }

  async collectionsOf(productIds: readonly Uuid[]): Promise<readonly ProductCollection[]> {
    if (productIds.length === 0) return [];
    const rows = await this.tx
      .select({
        productId: collectionProducts.productId,
        collectionId: collections.id,
        title: collections.title,
      })
      .from(collectionProducts)
      .innerJoin(
        collections,
        and(
          eq(collections.storeId, collectionProducts.storeId),
          eq(collections.id, collectionProducts.collectionId),
        ),
      )
      .where(
        and(
          this.ofStore(collectionProducts.storeId),
          inArray(collectionProducts.productId, [...productIds]),
        ),
      );
    // Verified boundary: identifiers are the UUIDs the database holds.
    return rows.map((row) => ({
      ...row,
      productId: row.productId as Uuid,
      collectionId: row.collectionId as Uuid,
    }));
  }

  async membershipsOf(
    productIds: readonly Uuid[],
    collectionIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, ReadonlySet<Uuid>>> {
    const memberships = new Map<Uuid, Set<Uuid>>();
    if (productIds.length === 0 || collectionIds.length === 0) return memberships;
    const rows = await this.tx
      .select({
        productId: collectionProducts.productId,
        collectionId: collectionProducts.collectionId,
      })
      .from(collectionProducts)
      .where(
        and(
          this.ofStore(collectionProducts.storeId),
          inArray(collectionProducts.productId, [...productIds]),
          inArray(collectionProducts.collectionId, [...collectionIds]),
        ),
      );
    for (const row of rows) {
      const productId = row.productId as Uuid;
      const found = memberships.get(productId) ?? new Set<Uuid>();
      memberships.set(productId, found.add(row.collectionId as Uuid));
    }
    return memberships;
  }

  async productOfVariant(variantId: Uuid): Promise<Uuid | null> {
    const [row] = await this.tx
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .where(and(this.ofStore(productVariants.storeId), eq(productVariants.id, variantId)))
      .limit(1);
    return row === undefined ? null : (row.productId as Uuid);
  }

  async hasActive(): Promise<boolean> {
    const rows = await this.tx
      .select({ id: products.id })
      .from(products)
      .where(this.#live(eq(products.status, 'active')))
      .limit(1);
    return rows.length > 0;
  }

  async count(): Promise<number> {
    const [row] = await this.tx.select({ count: count() }).from(products).where(this.#live());
    return row?.count ?? 0;
  }
}

/** Exported by `index.ts`; every method runs in the caller's open unit of work. */
export class CatalogProducts {
  readonly #units: Pick<UnitOfWork, 'scope'>;

  constructor(units: Pick<UnitOfWork, 'scope'>) {
    this.#units = units;
  }

  #reader(): ProductReader {
    return new ProductReader(this.#units.scope);
  }

  /** The live products among `ids`, in identifier order; deleted ones are left out. */
  snapshots(ids: readonly Uuid[]): Promise<readonly ProductSnapshot[]> {
    return this.#reader().snapshots(ids);
  }

  /** The next `limit` live products after `after`, in identifier order. */
  idsAfter(after: Uuid | null, limit: number): Promise<readonly Uuid[]> {
    return this.#reader().idsAfter(after, limit);
  }

  liveIds(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>> {
    return this.#reader().liveIds(ids);
  }

  /** Every product the collection holds, deleted ones included (they are indexed as gone). */
  idsInCollection(collectionId: Uuid): Promise<readonly Uuid[]> {
    return this.#reader().idsInCollection(collectionId);
  }

  /** The titles of the live products among `ids`. */
  productTitles(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    return this.#reader().titles(ids);
  }

  /** The titles of the collections among `ids` that exist, published or not. */
  collectionTitles(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    return this.#reader().collectionTitles(ids);
  }

  /** Which of `collectionIds` each product is in; a product in none of them is absent. */
  membershipsOf(
    productIds: readonly Uuid[],
    collectionIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, ReadonlySet<Uuid>>> {
    return this.#reader().membershipsOf(productIds, collectionIds);
  }

  /** Every collection each of the products is in: one entry for each pair. */
  collectionsOf(productIds: readonly Uuid[]): Promise<readonly ProductCollection[]> {
    return this.#reader().collectionsOf(productIds);
  }

  /** The product of a variant, removed variants included. */
  productOfVariant(variantId: Uuid): Promise<Uuid | null> {
    return this.#reader().productOfVariant(variantId);
  }

  /** Whether any product is active. */
  hasActive(): Promise<boolean> {
    return this.#reader().hasActive();
  }

  /** How many live products the store has. */
  count(): Promise<number> {
    return this.#reader().count();
  }
}
