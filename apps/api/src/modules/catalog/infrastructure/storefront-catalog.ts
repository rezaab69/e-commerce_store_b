// The catalog as shoppers see it, for the Storefront API (P3-WP3; API design §10.3). Every read here
// keeps to one rule, stated once for products (`#shownProducts`) and once for collections
// (`#shownCollections`): active products and published collections only. Read in the open unit
// of work, through a tenant repository, so the store filter and row-level security apply. Never a
// write.
import type { Uuid } from '@sb/core';
import {
  collectionProducts,
  collections,
  productMedia,
  productOptions,
  products,
  productVariants,
} from '@sb/db';
import {
  and,
  asc,
  count,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  type SQL,
  sql,
} from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { containing } from '../../../runtime/database/like.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { CollectionProductsQuery } from '../application/collection-ports.ts';
import { collectionRepositoryOf } from './postgres-collection-repository.ts';

interface ShownVariant {
  readonly id: Uuid;
  readonly title: string;
  readonly sku: string | null;
  readonly optionValues: readonly string[];
  readonly priceAmount: number;
  readonly compareAtAmount: number | null;
  readonly mediaId: Uuid | null;
}

/** An active product as a list shows it. */
export interface ShownProduct {
  readonly id: Uuid;
  readonly handle: string;
  readonly title: string;
  readonly vendor: string | null;
  readonly createdAt: Date;
  /** The featured image. */
  readonly mediaId: Uuid | null;
  /** The one after it. */
  readonly secondMediaId: Uuid | null;
  readonly options: readonly ShownOption[];
  /** Live variants in position order, never empty. */
  readonly variants: readonly ShownVariant[];
}

interface ShownOption {
  readonly name: string;
  readonly values: readonly string[];
}

/** An active product with everything its page shows. */
export interface ShownProductDetails extends ShownProduct {
  readonly descriptionHtml: string;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly templateSuffix: string | null;
  readonly publishedAt: Date | null;
  readonly updatedAt: Date;
  readonly mediaIds: readonly Uuid[];
}

/** A published collection. */
export interface ShownCollection {
  readonly id: Uuid;
  readonly handle: string;
  readonly title: string;
  readonly descriptionHtml: string;
  readonly mediaId: Uuid | null;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly templateSuffix: string | null;
  readonly sortOrder: CollectionProductsQuery['sortOrder'];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** A variant shoppers can buy, with its product's names, as a cart line shows it (P4-WP2). */
export interface ShownCartVariant extends ShownVariant {
  readonly productId: Uuid;
  readonly productHandle: string;
  readonly productTitle: string;
  readonly taxable: boolean;
  readonly requiresShipping: boolean;
  /** `null` when the merchant gave none. */
  readonly weightGrams: number | null;
  /** The variant's own image, else its product's first. */
  readonly imageId: Uuid | null;
}

/** An active product as a feed for shopping catalogs lists it (P6.5.4). */
export interface ShownFeedProduct {
  readonly id: Uuid;
  readonly handle: string;
  readonly title: string;
  readonly descriptionHtml: string;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly mediaIds: readonly Uuid[];
  readonly variants: readonly (ShownVariant & {
    readonly barcode: string | null;
    readonly weightGrams: number | null;
  })[];
}

/** A resource by its identifier, or by its handle. */
export type ShownReference = { readonly id: Uuid } | { readonly handle: string };

/** What a sitemap lists of a product or a collection (P3.8.3). */
export interface SitemapEntry {
  readonly handle: string;
  readonly updatedAt: Date;
}

interface OffsetPage {
  readonly offset: number;
  readonly limit: number;
}

export interface ShownPage {
  readonly sort: { readonly field: 'createdAt' | 'title'; readonly direction: 'asc' | 'desc' };
  readonly after: { readonly value: Date | string; readonly id: Uuid } | null;
  readonly limit: number;
}

function grouped<T extends { readonly productId: string }>(rows: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.productId);
    if (list === undefined) map.set(row.productId, [row]);
    else list.push(row);
  }
  return map;
}

/** The rows of `ids`, in their order; those missing are left out. */
function inOrderOf<T extends { readonly id: Uuid }>(ids: readonly Uuid[], rows: readonly T[]): T[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
}

const SUMMARY = {
  id: products.id,
  handle: products.handle,
  title: products.title,
  vendor: products.vendor,
  createdAt: products.createdAt,
};

type SummaryRow = Pick<typeof products.$inferSelect, keyof typeof SUMMARY>;

class ShownCatalogReader extends TenantRepository {
  #shownProducts(...conditions: (SQL | undefined)[]): SQL | undefined {
    return and(
      this.ofStore(products.storeId),
      eq(products.status, 'active'),
      isNull(products.deletedAt),
      ...conditions,
    );
  }

  #shownCollections(...conditions: (SQL | undefined)[]): SQL | undefined {
    return and(
      this.ofStore(collections.storeId),
      isNotNull(collections.publishedAt),
      ...conditions,
    );
  }

  async #variants(ids: readonly string[]): Promise<Map<string, ShownVariant[]>> {
    const rows = await this.tx
      .select({
        productId: productVariants.productId,
        id: productVariants.id,
        title: productVariants.title,
        sku: productVariants.sku,
        optionValues: productVariants.optionValues,
        priceAmount: productVariants.priceAmount,
        compareAtAmount: productVariants.compareAtAmount,
        mediaId: productVariants.mediaId,
      })
      .from(productVariants)
      .where(
        and(
          this.ofStore(productVariants.storeId),
          inArray(productVariants.productId, [...ids]),
          isNull(productVariants.deletedAt),
        ),
      )
      .orderBy(asc(productVariants.position));
    return new Map(
      [...grouped(rows)].map(([productId, list]) => [
        productId,
        list.map((row) => ({
          id: row.id as Uuid,
          title: row.title,
          sku: row.sku,
          optionValues: row.optionValues,
          priceAmount: row.priceAmount,
          compareAtAmount: row.compareAtAmount,
          mediaId: row.mediaId as Uuid | null,
        })),
      ]),
    );
  }

  /** Summaries with their variants, options and first two images, in the rows' order. */
  async #summaries(rows: readonly SummaryRow[]): Promise<ShownProduct[]> {
    if (rows.length === 0) return [];
    const ids = rows.map(({ id }) => id);
    const variants = await this.#variants(ids);
    const options = grouped(
      await this.tx
        .select({
          productId: productOptions.productId,
          name: productOptions.name,
          values: productOptions.values,
        })
        .from(productOptions)
        .where(and(this.ofStore(productOptions.storeId), inArray(productOptions.productId, ids)))
        .orderBy(asc(productOptions.position)),
    );
    const ranked = this.tx
      .select({
        productId: productMedia.productId,
        mediaId: productMedia.mediaId,
        place: sql<number>`row_number() over (
          partition by ${productMedia.productId} order by ${productMedia.position}
        )`
          .mapWith(Number)
          .as('place'),
      })
      .from(productMedia)
      .where(and(this.ofStore(productMedia.storeId), inArray(productMedia.productId, ids)))
      .as('ranked');
    const media = grouped(
      await this.tx
        .select({ productId: ranked.productId, mediaId: ranked.mediaId })
        .from(ranked)
        .where(lte(ranked.place, 2))
        .orderBy(asc(ranked.productId), asc(ranked.place)),
    );
    return rows.map((row) => {
      const [first, second] = media.get(row.id) ?? [];
      return {
        ...row,
        id: row.id as Uuid,
        mediaId: (first?.mediaId ?? null) as Uuid | null,
        secondMediaId: (second?.mediaId ?? null) as Uuid | null,
        options: (options.get(row.id) ?? []).map(({ name, values }) => ({ name, values })),
        variants: variants.get(row.id) ?? [],
      };
    });
  }

  async cartVariants(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, ShownCartVariant>> {
    if (ids.length === 0) return new Map();
    const rows = await this.tx
      .select({
        id: productVariants.id,
        title: productVariants.title,
        sku: productVariants.sku,
        optionValues: productVariants.optionValues,
        priceAmount: productVariants.priceAmount,
        compareAtAmount: productVariants.compareAtAmount,
        taxable: productVariants.isTaxable,
        requiresShipping: productVariants.requiresShipping,
        weightGrams: productVariants.weightGrams,
        mediaId: productVariants.mediaId,
        productId: products.id,
        productHandle: products.handle,
        productTitle: products.title,
      })
      .from(productVariants)
      .innerJoin(
        products,
        and(
          eq(products.storeId, productVariants.storeId),
          eq(products.id, productVariants.productId),
        ),
      )
      .where(
        this.#shownProducts(
          this.ofStore(productVariants.storeId),
          inArray(productVariants.id, [...ids]),
          isNull(productVariants.deletedAt),
        ),
      );
    const productIds = [...new Set(rows.map(({ productId }) => productId))];
    const media =
      productIds.length === 0
        ? []
        : await this.tx
            .selectDistinctOn([productMedia.productId], {
              productId: productMedia.productId,
              mediaId: productMedia.mediaId,
            })
            .from(productMedia)
            .where(
              and(this.ofStore(productMedia.storeId), inArray(productMedia.productId, productIds)),
            )
            .orderBy(asc(productMedia.productId), asc(productMedia.position));
    const firstImage = new Map(media.map(({ productId, mediaId }) => [productId, mediaId]));
    // Verified boundary: identifiers are the UUIDs the database holds.
    return new Map(
      rows.map((row) => [
        row.id as Uuid,
        {
          ...row,
          id: row.id as Uuid,
          productId: row.productId as Uuid,
          mediaId: row.mediaId as Uuid | null,
          imageId: (row.mediaId ?? firstImage.get(row.productId) ?? null) as Uuid | null,
        },
      ]),
    );
  }

  async feedProducts(after: Uuid | null, limit: number): Promise<readonly ShownFeedProduct[]> {
    const rows = await this.tx
      .select({
        id: products.id,
        handle: products.handle,
        title: products.title,
        descriptionHtml: products.descriptionHtml,
        vendor: products.vendor,
        productType: products.productType,
      })
      .from(products)
      .where(this.#shownProducts(after === null ? undefined : gt(products.id, after)))
      .orderBy(asc(products.id))
      .limit(limit);
    if (rows.length === 0) return [];
    const ids = rows.map(({ id }) => id);
    const variants = grouped(
      await this.tx
        .select({
          productId: productVariants.productId,
          id: productVariants.id,
          title: productVariants.title,
          sku: productVariants.sku,
          barcode: productVariants.barcode,
          weightGrams: productVariants.weightGrams,
          optionValues: productVariants.optionValues,
          priceAmount: productVariants.priceAmount,
          compareAtAmount: productVariants.compareAtAmount,
          mediaId: productVariants.mediaId,
        })
        .from(productVariants)
        .where(
          and(
            this.ofStore(productVariants.storeId),
            inArray(productVariants.productId, ids),
            isNull(productVariants.deletedAt),
          ),
        )
        .orderBy(asc(productVariants.position)),
    );
    const media = grouped(
      await this.tx
        .select({ productId: productMedia.productId, mediaId: productMedia.mediaId })
        .from(productMedia)
        .where(and(this.ofStore(productMedia.storeId), inArray(productMedia.productId, ids)))
        .orderBy(asc(productMedia.position)),
    );
    // Verified boundary: identifiers are the UUIDs the database holds.
    return rows.map((row) => ({
      ...row,
      id: row.id as Uuid,
      mediaIds: (media.get(row.id) ?? []).map(({ mediaId }) => mediaId as Uuid),
      variants: (variants.get(row.id) ?? []).map((variant) => ({
        ...variant,
        id: variant.id as Uuid,
        mediaId: variant.mediaId as Uuid | null,
      })),
    }));
  }

  async productsByIds(ids: readonly Uuid[]): Promise<readonly ShownProduct[]> {
    if (ids.length === 0) return [];
    const rows = await this.tx
      .select(SUMMARY)
      .from(products)
      .where(this.#shownProducts(inArray(products.id, [...ids])));
    return inOrderOf(ids, await this.#summaries(rows));
  }

  async products({ sort, after, limit }: ShownPage): Promise<readonly ShownProduct[]> {
    const order = [sort.field === 'title' ? products.title : products.createdAt, products.id];
    const rows = await this.tx
      .select(SUMMARY)
      .from(products)
      .where(
        this.#shownProducts(
          keysetAfter(order, sort.direction, after === null ? null : [after.value, after.id]),
        ),
      )
      .orderBy(...keysetOrder(order, sort.direction))
      .limit(limit);
    return this.#summaries(rows);
  }

  async product(reference: ShownReference): Promise<ShownProductDetails | null> {
    const [row] = await this.tx
      .select()
      .from(products)
      .where(
        this.#shownProducts(
          'id' in reference
            ? eq(products.id, reference.id)
            : // citext: case aside.
              eq(products.handle, reference.handle),
        ),
      )
      .limit(1);
    if (row === undefined) return null;
    // One after the other: a transaction is one connection, which runs one query at a time.
    const variants = await this.#variants([row.id]);
    const options = await this.tx
      .select({ name: productOptions.name, values: productOptions.values })
      .from(productOptions)
      .where(and(this.ofStore(productOptions.storeId), eq(productOptions.productId, row.id)))
      .orderBy(asc(productOptions.position));
    const media = await this.tx
      .select({ mediaId: productMedia.mediaId })
      .from(productMedia)
      .where(and(this.ofStore(productMedia.storeId), eq(productMedia.productId, row.id)))
      .orderBy(asc(productMedia.position));
    const mediaIds = media.map(({ mediaId }) => mediaId as Uuid);
    return {
      id: row.id as Uuid,
      handle: row.handle,
      title: row.title,
      vendor: row.vendor,
      createdAt: row.createdAt,
      mediaId: mediaIds[0] ?? null,
      secondMediaId: mediaIds[1] ?? null,
      variants: variants.get(row.id) ?? [],
      descriptionHtml: row.descriptionHtml,
      productType: row.productType,
      tags: row.tags,
      seoTitle: row.seoTitle,
      seoDescription: row.seoDescription,
      templateSuffix: row.templateSuffix,
      publishedAt: row.publishedAt,
      updatedAt: row.updatedAt,
      options,
      mediaIds,
    };
  }

  /**
   * Active products that share published collections, the type or the vendor of `of`: the most
   * shared collections first, then its type, then its vendor, then the newest.
   */
  async related(
    of: Pick<ShownProductDetails, 'id' | 'productType' | 'vendor'>,
    limit: number,
  ): Promise<readonly ShownProduct[]> {
    const { rows } = await this.tx.execute<{ id: string }>(sql`
      with shared as (
        select other.product_id, count(*) as collections
          from tenant.collection_products mine
          join tenant.collections c on c.store_id = mine.store_id and c.id = mine.collection_id
            and c.published_at is not null
          join tenant.collection_products other on other.store_id = mine.store_id
            and other.collection_id = mine.collection_id
         where mine.store_id = ${this.storeId} and mine.product_id = ${of.id}
         group by other.product_id
      )
      select p.id
        from tenant.products p
        left join shared s on s.product_id = p.id
       where p.store_id = ${this.storeId} and p.status = 'active' and p.deleted_at is null
         and p.id <> ${of.id}
         and (s.product_id is not null or p.product_type = ${of.productType}::text
           or p.vendor = ${of.vendor}::text)
       order by coalesce(s.collections, 0) desc,
         (p.product_type is not distinct from ${of.productType}::text
           and p.product_type is not null) desc,
         (p.vendor is not distinct from ${of.vendor}::text and p.vendor is not null) desc,
         p.created_at desc, p.id desc
       limit ${limit}`);
    return this.productsByIds(rows.map(({ id }) => id as Uuid));
  }

  #collections() {
    return this.tx
      .select({
        id: collections.id,
        handle: collections.handle,
        title: collections.title,
        descriptionHtml: collections.descriptionHtml,
        mediaId: collections.imageMediaId,
        seoTitle: collections.seoTitle,
        seoDescription: collections.seoDescription,
        templateSuffix: collections.templateSuffix,
        sortOrder: collections.sortOrder,
        createdAt: collections.createdAt,
        updatedAt: collections.updatedAt,
      })
      .from(collections);
  }

  async collection(reference: ShownReference): Promise<ShownCollection | null> {
    const [row] = await this.#collections()
      .where(
        this.#shownCollections(
          'id' in reference
            ? eq(collections.id, reference.id)
            : eq(collections.handle, reference.handle),
        ),
      )
      .limit(1);
    return row === undefined ? null : shownCollection(row);
  }

  async collectionsByIds(ids: readonly Uuid[]): Promise<readonly ShownCollection[]> {
    if (ids.length === 0) return [];
    const rows = await this.#collections().where(
      this.#shownCollections(inArray(collections.id, [...ids])),
    );
    return inOrderOf(ids, rows.map(shownCollection));
  }

  async collections({ sort, after, limit }: ShownPage): Promise<readonly ShownCollection[]> {
    const column = sort.field === 'title' ? collections.title : collections.createdAt;
    const order = [column, collections.id];
    const rows = await this.#collections()
      .where(
        this.#shownCollections(
          keysetAfter(order, sort.direction, after === null ? null : [after.value, after.id]),
        ),
      )
      .orderBy(...keysetOrder(order, sort.direction))
      .limit(limit);
    return rows.map(shownCollection);
  }

  async collectionsMatching(
    words: readonly string[],
    limit: number,
  ): Promise<readonly ShownCollection[]> {
    if (words.length === 0) return [];
    const rows = await this.#collections()
      .where(
        this.#shownCollections(...words.map((word) => ilike(collections.title, containing(word)))),
      )
      .orderBy(asc(collections.title), asc(collections.id))
      .limit(limit);
    return rows.map(shownCollection);
  }

  async shownCounts(): Promise<{ readonly products: number; readonly collections: number }> {
    const [shownProducts] = await this.tx
      .select({ total: count() })
      .from(products)
      .where(this.#shownProducts());
    const [shownCollections] = await this.tx
      .select({ total: count() })
      .from(collections)
      .where(this.#shownCollections());
    return { products: shownProducts?.total ?? 0, collections: shownCollections?.total ?? 0 };
  }

  async productEntries(page: OffsetPage): Promise<readonly SitemapEntry[]> {
    return this.tx
      .select({ handle: products.handle, updatedAt: products.updatedAt })
      .from(products)
      .where(this.#shownProducts())
      .orderBy(asc(products.id))
      .offset(page.offset)
      .limit(page.limit);
  }

  async collectionEntries(page: OffsetPage): Promise<readonly SitemapEntry[]> {
    return this.tx
      .select({ handle: collections.handle, updatedAt: collections.updatedAt })
      .from(collections)
      .where(this.#shownCollections())
      .orderBy(asc(collections.id))
      .offset(page.offset)
      .limit(page.limit);
  }

  async inMerchantOrder(
    collectionId: Uuid,
    ids: readonly Uuid[],
    page: { readonly offset: number; readonly limit: number },
  ): Promise<readonly Uuid[]> {
    if (ids.length === 0) return [];
    const rows = await this.tx
      .select({ id: collectionProducts.productId })
      .from(collectionProducts)
      .where(
        and(
          this.ofStore(collectionProducts.storeId),
          eq(collectionProducts.collectionId, collectionId),
          inArray(collectionProducts.productId, [...ids]),
        ),
      )
      .orderBy(asc(collectionProducts.position), asc(collectionProducts.productId))
      .offset(page.offset)
      .limit(page.limit);
    return rows.map(({ id }) => id as Uuid);
  }
}

function shownCollection(
  row: Omit<ShownCollection, 'id' | 'mediaId'> & { id: string; mediaId: string | null },
): ShownCollection {
  return { ...row, id: row.id as Uuid, mediaId: row.mediaId as Uuid | null };
}

/** Exported by `index.ts`; every method runs in the caller's open unit of work. */
export class StorefrontCatalog {
  readonly #units: Pick<UnitOfWork, 'scope'>;

  constructor(units: Pick<UnitOfWork, 'scope'>) {
    this.#units = units;
  }

  #reader(): ShownCatalogReader {
    return new ShownCatalogReader(this.#units.scope);
  }

  products(page: ShownPage): Promise<readonly ShownProduct[]> {
    return this.#reader().products(page);
  }

  /** Those of `ids` shoppers can see, in the order of `ids`. */
  productsByIds(ids: readonly Uuid[]): Promise<readonly ShownProduct[]> {
    return this.#reader().productsByIds(ids);
  }

  product(reference: ShownReference): Promise<ShownProductDetails | null> {
    return this.#reader().product(reference);
  }

  /** The variants among `ids` shoppers can buy: live, of an active product. Others are absent. */
  cartVariants(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, ShownCartVariant>> {
    return this.#reader().cartVariants(ids);
  }

  related(
    of: Pick<ShownProductDetails, 'id' | 'productType' | 'vendor'>,
    limit: number,
  ): Promise<readonly ShownProduct[]> {
    return this.#reader().related(of, limit);
  }

  collections(page: ShownPage): Promise<readonly ShownCollection[]> {
    return this.#reader().collections(page);
  }

  collectionsByIds(ids: readonly Uuid[]): Promise<readonly ShownCollection[]> {
    return this.#reader().collectionsByIds(ids);
  }

  collection(reference: ShownReference): Promise<ShownCollection | null> {
    return this.#reader().collection(reference);
  }

  /** Published collections whose title holds every word, case aside, by title. */
  collectionsMatching(
    words: readonly string[],
    limit: number,
  ): Promise<readonly ShownCollection[]> {
    return this.#reader().collectionsMatching(words, limit);
  }

  /** A page of a collection's active products, with the sort value of each for the next page. */
  async collectionProducts(
    query: Omit<CollectionProductsQuery, 'activeOnly'>,
  ): Promise<readonly { readonly id: Uuid; readonly sortValue: string | number }[]> {
    const repository = collectionRepositoryOf(this.#units)();
    const records = await repository.products({ ...query, activeOnly: true });
    return records.map(({ id, sortValue }) => ({ id, sortValue }));
  }

  /** How many products and collections shoppers can see. */
  shownCounts(): Promise<{ readonly products: number; readonly collections: number }> {
    return this.#reader().shownCounts();
  }

  /**
   * A page of the handles of what shoppers can see, for a sitemap: by identifier, so a page keeps
   * its entries as others change.
   */
  sitemapEntries(
    resource: 'products' | 'collections',
    page: OffsetPage,
  ): Promise<readonly SitemapEntry[]> {
    const reader = this.#reader();
    return resource === 'products' ? reader.productEntries(page) : reader.collectionEntries(page);
  }

  /** Active products with all a shopping catalog wants to know, by identifier. */
  feedProducts(after: Uuid | null, limit: number): Promise<readonly ShownFeedProduct[]> {
    return this.#reader().feedProducts(after, limit);
  }

  /** A page of `ids` in the merchant's order of a manual collection; others are left out. */
  inMerchantOrder(
    collectionId: Uuid,
    ids: readonly Uuid[],
    page: { readonly offset: number; readonly limit: number },
  ): Promise<readonly Uuid[]> {
    return this.#reader().inMerchantOrder(collectionId, ids, page);
  }
}
