// The store's products (`tenant.products` with its options, variants and media; data model §4)
// through a tenant repository of the current unit of work, so the store filter and row-level
// security apply. A product is saved as one unit: a conditional update of its row at the expected
// version, then its options, variants and media. Variants keep their rows (and identifiers) while
// they continue; those that leave are soft-deleted, since orders may refer to them.
import type { Uuid } from '@sb/core';
import {
  collectionProducts,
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
  inArray,
  isNull,
  lte,
  max,
  min,
  notInArray,
  type SQL,
  sql,
} from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { containing } from '../../../runtime/database/like.ts';
import { TenantRepository, type TenantScope } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  ProductListQuery,
  ProductRecord,
  ProductRepository,
  ProductState,
  ProductSummaryRecord,
  ReleasedProduct,
  SaveOutcome,
  VariantRecord,
} from '../application/ports.ts';
import type { OptionSpec } from '../domain/variant-matrix.ts';
import { violates } from './sql-helpers.ts';
import type { StockedVariantsRegistry } from './stocked-variants.ts';

type ProductRow = typeof products.$inferSelect;
type VariantRow = typeof productVariants.$inferSelect;

const HANDLE_KEY = 'products_store_id_handle_key';

function variantOf(row: VariantRow): VariantRecord {
  return {
    id: row.id as Uuid,
    title: row.title,
    optionValues: row.optionValues,
    position: row.position,
    sku: row.sku,
    barcode: row.barcode,
    priceAmount: row.priceAmount,
    compareAtAmount: row.compareAtAmount,
    costAmount: row.costAmount,
    taxable: row.isTaxable,
    requiresShipping: row.requiresShipping,
    weightGrams: row.weightGrams,
    inventoryTracked: row.inventoryTracked,
    inventoryPolicy: row.inventoryPolicy,
    lowStockThreshold: row.lowStockThreshold,
    mediaId: row.mediaId as Uuid | null,
  };
}

function fieldsOf(row: ProductRow) {
  return {
    id: row.id as Uuid,
    title: row.title,
    handle: row.handle,
    descriptionHtml: row.descriptionHtml,
    status: row.status,
    vendor: row.vendor,
    productType: row.productType,
    tags: row.tags,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    templateSuffix: row.templateSuffix,
    publishedAt: row.publishedAt,
    publishAt: row.publishAt,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** The columns of a variant row, from its record. */
function variantColumns(variant: VariantRecord) {
  return {
    title: variant.title,
    optionValues: [...variant.optionValues],
    position: variant.position,
    sku: variant.sku,
    barcode: variant.barcode,
    priceAmount: variant.priceAmount,
    compareAtAmount: variant.compareAtAmount,
    costAmount: variant.costAmount,
    isTaxable: variant.taxable,
    requiresShipping: variant.requiresShipping,
    weightGrams: variant.weightGrams,
    inventoryTracked: variant.inventoryTracked,
    inventoryPolicy: variant.inventoryPolicy,
    lowStockThreshold: variant.lowStockThreshold,
    mediaId: variant.mediaId,
  };
}

/** The columns of a product row that a save writes. */
function productColumns(state: ProductState) {
  return {
    title: state.title,
    handle: state.handle,
    descriptionHtml: state.descriptionHtml,
    status: state.status,
    vendor: state.vendor,
    productType: state.productType,
    tags: [...state.tags],
    seoTitle: state.seoTitle,
    seoDescription: state.seoDescription,
    templateSuffix: state.templateSuffix,
    publishedAt: state.publishedAt,
    publishAt: state.publishAt,
  };
}

class PostgresProductRepository extends TenantRepository implements ProductRepository {
  readonly #stocked: StockedVariantsRegistry;

  constructor(scope: TenantScope, stocked: StockedVariantsRegistry) {
    super(scope);
    this.#stocked = stocked;
  }

  #live(...conditions: (SQL | undefined)[]): SQL | undefined {
    return and(this.ofStore(products.storeId), isNull(products.deletedAt), ...conditions);
  }

  async find(id: Uuid): Promise<ProductRecord | null> {
    const [row] = await this.tx
      .select()
      .from(products)
      .where(this.#live(eq(products.id, id)));
    if (row === undefined) return null;
    // One after the other: a transaction is one connection, which runs one query at a time.
    const options = await this.#optionsOf([id]);
    const variants = await this.variantsOf([id]);
    const media = await this.mediaOf([id]);
    return {
      ...fieldsOf(row),
      options: options.get(id) ?? [],
      variants: variants.get(id) ?? [],
      mediaIds: media.get(id) ?? [],
    };
  }

  async list(query: ProductListQuery): Promise<readonly ProductSummaryRecord[]> {
    const { field, direction } = query.sort;
    const sortColumn =
      field === 'title'
        ? products.title
        : field === 'createdAt'
          ? products.createdAt
          : products.updatedAt;
    const sort = [sortColumn, products.id];
    const conditions: (SQL | undefined)[] = [
      keysetAfter(
        sort,
        direction,
        query.after === null ? null : [query.after.value, query.after.id],
      ),
    ];
    if (query.search !== null) {
      // The two searches each use their trigram index; their union names the products.
      const pattern = containing(query.search);
      conditions.push(
        sql`${products.id} in (
          select ${products.id} from ${products}
          where ${this.#live(sql`${products.title} ilike ${pattern}`)}
          union
          select ${productVariants.productId} from ${productVariants}
          where ${and(
            this.ofStore(productVariants.storeId),
            isNull(productVariants.deletedAt),
            sql`${productVariants.sku} ilike ${pattern}`,
          )}
        )`,
      );
    }
    if (query.ids !== undefined) conditions.push(inArray(products.id, [...query.ids]));
    if (query.status !== null) conditions.push(eq(products.status, query.status));
    if (query.vendor !== null) {
      conditions.push(sql`lower(${products.vendor}) = lower(${query.vendor})`);
    }
    if (query.productType !== null) {
      conditions.push(sql`lower(${products.productType}) = lower(${query.productType})`);
    }
    if (query.tag !== null) {
      conditions.push(sql`${products.tags} @> array[${query.tag}]::text[]`);
    }
    if (query.collectionId !== null) {
      conditions.push(
        sql`${products.id} in (
          select ${collectionProducts.productId} from ${collectionProducts}
          where ${and(
            this.ofStore(collectionProducts.storeId),
            eq(collectionProducts.collectionId, query.collectionId),
          )}
        )`,
      );
    }
    if (query.stock !== null) {
      const tracked = (stocked: boolean) => sql`select ${productVariants.productId}
        from ${productVariants}
        where ${and(
          this.ofStore(productVariants.storeId),
          isNull(productVariants.deletedAt),
          eq(productVariants.inventoryTracked, true),
          stocked
            ? sql`${productVariants.id} in (${this.#stocked.subquery(this.storeId)})`
            : undefined,
        )}`;
      conditions.push(
        query.stock === 'in_stock'
          ? sql`${products.id} in (${tracked(true)})`
          : sql`${products.id} in (${tracked(false)}) and ${products.id} not in (${tracked(true)})`,
      );
    }
    const rows = await this.tx
      .select()
      .from(products)
      .where(this.#live(...conditions))
      .orderBy(...keysetOrder(sort, direction))
      .limit(query.limit);
    if (rows.length === 0) return [];

    const ids = rows.map(({ id }) => id as Uuid);
    const options = await this.#optionsOf(ids);
    const prices = await this.tx
      .select({
        productId: productVariants.productId,
        count: count(),
        min: min(productVariants.priceAmount),
        max: max(productVariants.priceAmount),
      })
      .from(productVariants)
      .where(
        and(
          this.ofStore(productVariants.storeId),
          inArray(productVariants.productId, ids),
          isNull(productVariants.deletedAt),
        ),
      )
      .groupBy(productVariants.productId);
    const featured = await this.tx
      .selectDistinctOn([productMedia.productId], {
        productId: productMedia.productId,
        mediaId: productMedia.mediaId,
      })
      .from(productMedia)
      .where(and(this.ofStore(productMedia.storeId), inArray(productMedia.productId, ids)))
      .orderBy(productMedia.productId, productMedia.position);
    const priceOf = new Map(prices.map((row) => [row.productId, row]));
    const featuredOf = new Map(featured.map((row) => [row.productId, row.mediaId as Uuid]));
    return rows.map((row) => {
      const price = priceOf.get(row.id);
      return {
        ...fieldsOf(row),
        options: options.get(row.id as Uuid) ?? [],
        variantCount: price?.count ?? 0,
        // Mapped through the column: numbers, as the amounts are.
        minPriceAmount: price?.min ?? 0,
        maxPriceAmount: price?.max ?? 0,
        featuredMediaId: featuredOf.get(row.id) ?? null,
      };
    });
  }

  async #optionsOf(productIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, OptionSpec[]>> {
    const rows = await this.tx
      .select({
        productId: productOptions.productId,
        name: productOptions.name,
        values: productOptions.values,
      })
      .from(productOptions)
      .where(
        and(
          this.ofStore(productOptions.storeId),
          inArray(productOptions.productId, [...productIds]),
        ),
      )
      .orderBy(productOptions.productId, asc(productOptions.position));
    const grouped = new Map<Uuid, OptionSpec[]>();
    for (const row of rows) {
      const id = row.productId as Uuid;
      grouped.set(id, [...(grouped.get(id) ?? []), { name: row.name, values: row.values }]);
    }
    return grouped;
  }

  async variantsOf(
    productIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, readonly VariantRecord[]>> {
    if (productIds.length === 0) return new Map();
    const rows = await this.tx
      .select()
      .from(productVariants)
      .where(
        and(
          this.ofStore(productVariants.storeId),
          inArray(productVariants.productId, [...productIds]),
          isNull(productVariants.deletedAt),
        ),
      )
      .orderBy(productVariants.productId, asc(productVariants.position));
    const grouped = new Map<Uuid, VariantRecord[]>();
    for (const row of rows) {
      const id = row.productId as Uuid;
      grouped.set(id, [...(grouped.get(id) ?? []), variantOf(row)]);
    }
    return grouped;
  }

  async mediaOf(productIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, readonly Uuid[]>> {
    if (productIds.length === 0) return new Map();
    const rows = await this.tx
      .select({ productId: productMedia.productId, mediaId: productMedia.mediaId })
      .from(productMedia)
      .where(
        and(this.ofStore(productMedia.storeId), inArray(productMedia.productId, [...productIds])),
      )
      .orderBy(productMedia.productId, asc(productMedia.position));
    const grouped = new Map<Uuid, Uuid[]>();
    for (const row of rows) {
      const id = row.productId as Uuid;
      grouped.set(id, [...(grouped.get(id) ?? []), row.mediaId as Uuid]);
    }
    return grouped;
  }

  async idOfHandle(handle: string): Promise<Uuid | null> {
    const [row] = await this.tx
      .select({ id: products.id })
      .from(products)
      // citext: case aside.
      .where(this.#live(eq(products.handle, handle)))
      .limit(1);
    return (row?.id as Uuid | undefined) ?? null;
  }

  async handleTaken(handle: string, except: Uuid | null): Promise<boolean> {
    const [row] = await this.tx
      .select({ id: products.id })
      .from(products)
      .where(
        this.#live(
          // citext: case aside.
          eq(products.handle, handle),
          except === null ? undefined : sql`${products.id} <> ${except}`,
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async handlesLike(base: string): Promise<readonly string[]> {
    // Handles hold no `%` or `_`; citext's `like` ignores case.
    const rows = await this.tx
      .select({ handle: products.handle })
      .from(products)
      .where(
        this.#live(sql`(${products.handle} = ${base} or ${products.handle} like ${`${base}-%`})`),
      );
    const prefix = `${base.toLowerCase()}-`;
    return rows
      .map(({ handle }) => handle)
      .filter((handle) => {
        const lower = handle.toLowerCase();
        if (lower === base.toLowerCase()) return true;
        const rest = lower.startsWith(prefix) ? lower.slice(prefix.length) : '';
        return /^[0-9]+$/u.test(rest);
      });
  }

  async dueToPublish(now: Date, limit: number): Promise<readonly Uuid[]> {
    const rows = await this.tx
      .select({ id: products.id })
      .from(products)
      .where(this.#live(lte(products.publishAt, now)))
      .orderBy(asc(products.publishAt))
      .limit(limit);
    return rows.map(({ id }) => id as Uuid);
  }

  async count(): Promise<number> {
    const [row] = await this.tx.select({ count: count() }).from(products).where(this.#live());
    return row?.count ?? 0;
  }

  async insert(id: Uuid, state: ProductState, now: Date): Promise<'saved' | 'handle_taken'> {
    const inserted = await this.tx
      .insert(products)
      .values({
        ...productColumns(state),
        id,
        storeId: this.storeId,
        createdAt: now,
        updatedAt: now,
      })
      // Another product took the handle meanwhile: the only unique index a new row can meet.
      .onConflictDoNothing()
      .returning({ id: products.id });
    if (inserted.length === 0) return 'handle_taken';
    await this.#writeOptions(id, state.options);
    await this.#insertVariants(id, state.variants, now);
    await this.#writeMedia(id, state.mediaIds);
    return 'saved';
  }

  async save(
    id: Uuid,
    expectedVersion: number,
    state: ProductState,
    now: Date,
  ): Promise<SaveOutcome> {
    let updated: { id: string }[];
    try {
      // In a savepoint: a handle another product took meanwhile fails this statement alone.
      updated = await this.tx.transaction((savepoint) =>
        savepoint
          .update(products)
          .set({
            ...productColumns(state),
            version: sql`${products.version} + 1`,
            updatedAt: now,
          })
          .where(this.#live(eq(products.id, id), eq(products.version, expectedVersion)))
          .returning({ id: products.id }),
      );
    } catch (error) {
      if (violates(error, HANDLE_KEY)) return 'handle_taken';
      throw error;
    }
    if (updated.length === 0) return 'version_conflict';

    await this.tx
      .delete(productOptions)
      .where(and(this.ofStore(productOptions.storeId), eq(productOptions.productId, id)));
    await this.#writeOptions(id, state.options);
    await this.#replaceVariants(id, state.variants, now);
    const current = (await this.mediaOf([id])).get(id) ?? [];
    // Rewritten only when changed: the use case locked the media it starts to show.
    if (current.join() !== state.mediaIds.join()) {
      await this.tx
        .delete(productMedia)
        .where(and(this.ofStore(productMedia.storeId), eq(productMedia.productId, id)));
      await this.#writeMedia(id, state.mediaIds);
    }
    return 'saved';
  }

  async #writeOptions(productId: Uuid, options: readonly OptionSpec[]): Promise<void> {
    if (options.length === 0) return;
    await this.tx.insert(productOptions).values(
      options.map((option, index) => ({
        storeId: this.storeId,
        productId,
        name: option.name,
        position: index + 1,
        values: [...option.values],
      })),
    );
  }

  async #insertVariants(
    productId: Uuid,
    variants: readonly VariantRecord[],
    now: Date,
  ): Promise<void> {
    if (variants.length === 0) return;
    await this.tx.insert(productVariants).values(
      variants.map((variant) => ({
        ...variantColumns(variant),
        id: variant.id,
        storeId: this.storeId,
        productId,
        createdAt: now,
        updatedAt: now,
      })),
    );
  }

  /** Keeps the variants that continue, soft-deletes those that leave, inserts the new ones. */
  async #replaceVariants(
    productId: Uuid,
    variants: readonly VariantRecord[],
    now: Date,
  ): Promise<void> {
    const ofProduct = and(
      this.ofStore(productVariants.storeId),
      eq(productVariants.productId, productId),
      isNull(productVariants.deletedAt),
    );
    const existing = await this.tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(ofProduct);
    const existingIds = new Set(existing.map(({ id }) => id));
    const kept = variants.filter(({ id }) => existingIds.has(id));
    const added = variants.filter(({ id }) => !existingIds.has(id));
    const keptIds = kept.map(({ id }) => id);

    await this.tx
      .update(productVariants)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(ofProduct, keptIds.length === 0 ? undefined : notInArray(productVariants.id, keptIds)),
      );
    if (kept.length > 0) {
      // Values may move between kept variants (a swap): each first takes a value of its own, so
      // the unique index on the values never sees two alike in between.
      await this.tx
        .update(productVariants)
        .set({ optionValues: sql`array['#' || ${productVariants.id}::text]` })
        .where(and(ofProduct, inArray(productVariants.id, keptIds)));
      const rows = kept.map((variant) => ({
        id: variant.id,
        title: variant.title,
        option_values: variant.optionValues,
        position: variant.position,
        sku: variant.sku,
        barcode: variant.barcode,
        price_amount: variant.priceAmount,
        compare_at_amount: variant.compareAtAmount,
        cost_amount: variant.costAmount,
        is_taxable: variant.taxable,
        requires_shipping: variant.requiresShipping,
        weight_grams: variant.weightGrams,
        inventory_tracked: variant.inventoryTracked,
        inventory_policy: variant.inventoryPolicy,
        low_stock_threshold: variant.lowStockThreshold,
        media_id: variant.mediaId,
      }));
      // One statement for every kept variant.
      await this.tx.execute(sql`
        update ${productVariants} as v set
          title = n.title, option_values = n.option_values, position = n.position, sku = n.sku,
          barcode = n.barcode, price_amount = n.price_amount,
          compare_at_amount = n.compare_at_amount, cost_amount = n.cost_amount,
          is_taxable = n.is_taxable, requires_shipping = n.requires_shipping,
          weight_grams = n.weight_grams, inventory_tracked = n.inventory_tracked,
          inventory_policy = n.inventory_policy, low_stock_threshold = n.low_stock_threshold,
          media_id = n.media_id, updated_at = ${now}
        from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as n(
          id uuid, title text, option_values text[], position integer, sku text, barcode text,
          price_amount bigint, compare_at_amount bigint, cost_amount bigint, is_taxable boolean,
          requires_shipping boolean, weight_grams integer, inventory_tracked boolean,
          inventory_policy text, low_stock_threshold integer, media_id uuid
        )
        where v.store_id = ${this.storeId} and v.product_id = ${productId} and v.id = n.id
          and v.deleted_at is null`);
    }
    await this.#insertVariants(productId, added, now);
  }

  async #writeMedia(productId: Uuid, mediaIds: readonly Uuid[]): Promise<void> {
    if (mediaIds.length === 0) return;
    await this.tx.insert(productMedia).values(
      mediaIds.map((mediaId, index) => ({
        storeId: this.storeId,
        productId,
        mediaId,
        position: index + 1,
      })),
    );
  }

  async softDelete(id: Uuid, expectedVersion: number, now: Date): Promise<boolean> {
    const deleted = await this.tx
      .update(products)
      .set({ deletedAt: now, updatedAt: now, version: sql`${products.version} + 1` })
      .where(this.#live(eq(products.id, id), eq(products.version, expectedVersion)))
      .returning({ id: products.id });
    if (deleted.length === 0) return false;
    await this.tx
      .update(productVariants)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          this.ofStore(productVariants.storeId),
          eq(productVariants.productId, id),
          isNull(productVariants.deletedAt),
        ),
      );
    return true;
  }

  async mediaUses(mediaId: Uuid): Promise<number> {
    const [row] = await this.tx
      .select({ count: count() })
      .from(productMedia)
      .innerJoin(
        products,
        and(eq(products.storeId, productMedia.storeId), eq(products.id, productMedia.productId)),
      )
      .where(
        and(
          this.ofStore(productMedia.storeId),
          eq(productMedia.mediaId, mediaId),
          isNull(products.deletedAt),
        ),
      );
    return row?.count ?? 0;
  }

  async releaseMedia(mediaId: Uuid, now: Date): Promise<readonly ReleasedProduct[]> {
    // The products first, then their rows, in the order every change of a product takes them:
    // an edit of the same product waits here instead of deadlocking with the release.
    const holders = await this.tx.execute<{ id: string }>(sql`
      select ${products.id} as id from ${products}
      where ${products.storeId} = ${this.storeId} and ${products.id} in (
        select ${productMedia.productId} from ${productMedia}
        where ${productMedia.storeId} = ${this.storeId} and ${productMedia.mediaId} = ${mediaId}
        union
        select ${productVariants.productId} from ${productVariants}
        where ${productVariants.storeId} = ${this.storeId} and ${productVariants.mediaId} = ${mediaId}
      )
      order by ${products.id}
      for update`);
    if (holders.rows.length === 0) return [];
    // Deleted products let go of it too, so that the media cleanup can remove its row.
    const fromMedia = await this.tx
      .delete(productMedia)
      .where(and(this.ofStore(productMedia.storeId), eq(productMedia.mediaId, mediaId)))
      .returning({ productId: productMedia.productId });
    const fromVariants = await this.tx
      .update(productVariants)
      .set({ mediaId: null, updatedAt: now })
      .where(and(this.ofStore(productVariants.storeId), eq(productVariants.mediaId, mediaId)))
      .returning({ productId: productVariants.productId });
    const ids = [...new Set([...fromMedia, ...fromVariants].map(({ productId }) => productId))];
    if (ids.length === 0) return [];
    const changed = await this.tx
      .update(products)
      .set({ version: sql`${products.version} + 1`, updatedAt: now })
      .where(this.#live(inArray(products.id, ids)))
      .returning({ id: products.id, handle: products.handle, status: products.status });
    return changed.map((row) => ({ id: row.id as Uuid, handle: row.handle, status: row.status }));
  }
}

export function productRepositoryOf(
  units: UnitOfWork,
  stocked: StockedVariantsRegistry,
): () => ProductRepository {
  return () => new PostgresProductRepository(units.scope, stocked);
}
