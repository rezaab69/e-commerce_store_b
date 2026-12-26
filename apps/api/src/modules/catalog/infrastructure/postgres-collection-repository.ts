// The store's collections (`tenant.collections`, `tenant.collection_products`; data model §4)
// through a tenant repository of the current unit of work, so the store filter and row-level
// security apply. A collection is saved by a conditional update at the expected version; a manual
// collection's products are replaced with it. Matching (CAT-005) locks automated collections
// `FOR SHARE` per product and `FOR UPDATE` per rebuild, and the product `FOR UPDATE`, so the two
// never interleave. Every read of products leaves out deleted ones.
import type { Uuid } from '@sb/core';
import { collectionProducts, collections, products, productVariants } from '@sb/db';
import { and, asc, count, eq, gt, inArray, isNull, type SQL, sql } from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { containing } from '../../../runtime/database/like.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  CollectionListQuery,
  CollectionProductRecord,
  CollectionProductsQuery,
  CollectionRecord,
  CollectionRef,
  CollectionRepository,
  CollectionSaveOutcome,
  CollectionState,
  MatchingCollection,
  ProductSubject,
} from '../application/collection-ports.ts';
import type { ProductStatus } from '../application/ports.ts';
import type { CollectionRule } from '../domain/collection-rules.ts';
import { violates } from './sql-helpers.ts';

type CollectionRow = typeof collections.$inferSelect;

const HANDLE_KEY = 'collections_store_id_handle_key';

/** Rows per insert or delete of memberships: well within PostgreSQL's 65,535 parameters. */
const CHUNK = 1_000;

function chunks<T>(items: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += CHUNK) {
    result.push(items.slice(start, start + CHUNK));
  }
  return result;
}

/**
 * Its products that are not deleted. Qualified by hand: Drizzle leaves the columns of a one-table
 * select unqualified, which inside the subquery would name the inner tables' columns.
 */
const PRODUCTS_COUNT = sql<number>`(
  select count(*)::int from tenant.collection_products cp
  join tenant.products p on p.store_id = cp.store_id and p.id = cp.product_id
  where cp.store_id = "collections"."store_id" and cp.collection_id = "collections"."id"
    and p.deleted_at is null
)`;

function rulesOf(row: CollectionRow): readonly CollectionRule[] {
  // Verified boundary: only the use cases write rules, from the contract's `CollectionRule`.
  return row.rules as readonly CollectionRule[];
}

function stateOf(row: CollectionRow): CollectionState {
  return {
    title: row.title,
    handle: row.handle,
    descriptionHtml: row.descriptionHtml,
    kind: row.kind,
    rules: rulesOf(row),
    rulesMatch: row.rulesMatch,
    sortOrder: row.sortOrder,
    imageMediaId: row.imageMediaId as Uuid | null,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    templateSuffix: row.templateSuffix,
    publishedAt: row.publishedAt,
    rulesRevision: row.rulesRevision,
  };
}

function recordOf(row: CollectionRow & { readonly productsCount: number }): CollectionRecord {
  return {
    ...stateOf(row),
    id: row.id as Uuid,
    version: row.version,
    membershipRevision: row.membershipRevision,
    productsCount: row.productsCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function matchingOf(row: CollectionRow): MatchingCollection {
  return {
    id: row.id as Uuid,
    handle: row.handle,
    kind: row.kind,
    rules: rulesOf(row),
    rulesMatch: row.rulesMatch,
    rulesRevision: row.rulesRevision,
    membershipRevision: row.membershipRevision,
  };
}

function columnsOf(state: CollectionState) {
  return {
    title: state.title,
    handle: state.handle,
    descriptionHtml: state.descriptionHtml,
    kind: state.kind,
    rules: state.rules,
    rulesMatch: state.rulesMatch,
    sortOrder: state.sortOrder,
    imageMediaId: state.imageMediaId,
    seoTitle: state.seoTitle,
    seoDescription: state.seoDescription,
    templateSuffix: state.templateSuffix,
    publishedAt: state.publishedAt,
    rulesRevision: state.rulesRevision,
  };
}

const REF = { id: collections.id, handle: collections.handle, kind: collections.kind };

function refOf(row: { id: string; handle: string; kind: CollectionRef['kind'] }): CollectionRef {
  return { id: row.id as Uuid, handle: row.handle, kind: row.kind };
}

/** How a sort order orders a collection's products: the value, its direction, its SQL type. */
function productSort(sortOrder: CollectionProductsQuery['sortOrder']): {
  readonly value: SQL;
  readonly direction: 'asc' | 'desc';
  readonly cast: SQL;
} {
  const lowestPrice = sql`(select min(v.price_amount) from tenant.product_variants v
    where v.store_id = p.store_id and v.product_id = p.id and v.deleted_at is null)`;
  switch (sortOrder) {
    case 'manual':
      return { value: sql`cp.position`, direction: 'asc', cast: sql`integer` };
    case 'title_asc':
      return { value: sql`p.title`, direction: 'asc', cast: sql`text` };
    case 'title_desc':
      return { value: sql`p.title`, direction: 'desc', cast: sql`text` };
    case 'created_asc':
      return { value: sql`p.created_at`, direction: 'asc', cast: sql`timestamptz` };
    case 'created_desc':
      return { value: sql`p.created_at`, direction: 'desc', cast: sql`timestamptz` };
    case 'price_asc':
      return { value: lowestPrice, direction: 'asc', cast: sql`bigint` };
    case 'price_desc':
      return { value: lowestPrice, direction: 'desc', cast: sql`bigint` };
  }
}

class PostgresCollectionRepository extends TenantRepository implements CollectionRepository {
  #select() {
    return this.tx
      .select({
        row: collections,
        productsCount: PRODUCTS_COUNT,
      })
      .from(collections);
  }

  async find(id: Uuid): Promise<CollectionRecord | null> {
    const [found] = await this.#select()
      .where(and(this.ofStore(collections.storeId), eq(collections.id, id)))
      .limit(1);
    return found === undefined
      ? null
      : recordOf({ ...found.row, productsCount: found.productsCount });
  }

  async list(query: CollectionListQuery): Promise<readonly CollectionRecord[]> {
    const { field, direction } = query.sort;
    const sortColumn =
      field === 'title'
        ? collections.title
        : field === 'createdAt'
          ? collections.createdAt
          : collections.updatedAt;
    const sort = [sortColumn, collections.id];
    const rows = await this.#select()
      .where(
        and(
          this.ofStore(collections.storeId),
          keysetAfter(
            sort,
            direction,
            query.after === null ? null : [query.after.value, query.after.id],
          ),
          query.search === null
            ? undefined
            : sql`${collections.title} ilike ${containing(query.search)}`,
          query.kind === null ? undefined : eq(collections.kind, query.kind),
          query.ids === undefined ? undefined : inArray(collections.id, [...query.ids]),
        ),
      )
      .orderBy(...keysetOrder(sort, direction))
      .limit(query.limit);
    return rows.map(({ row, productsCount }) => recordOf({ ...row, productsCount }));
  }

  async handleTaken(handle: string, except: Uuid | null): Promise<boolean> {
    const [row] = await this.tx
      .select({ id: collections.id })
      .from(collections)
      .where(
        and(
          this.ofStore(collections.storeId),
          // citext: case aside.
          eq(collections.handle, handle),
          except === null ? undefined : sql`${collections.id} <> ${except}`,
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async handlesLike(base: string): Promise<readonly string[]> {
    // Handles hold no `%` or `_`; citext's `like` ignores case.
    const rows = await this.tx
      .select({ handle: collections.handle })
      .from(collections)
      .where(
        and(
          this.ofStore(collections.storeId),
          sql`(${collections.handle} = ${base} or ${collections.handle} like ${`${base}-%`})`,
        ),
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

  async insert(id: Uuid, state: CollectionState, now: Date): Promise<'saved' | 'handle_taken'> {
    const inserted = await this.tx
      .insert(collections)
      .values({ ...columnsOf(state), id, storeId: this.storeId, createdAt: now, updatedAt: now })
      // Another collection took the handle meanwhile: the only unique key a new row can meet.
      .onConflictDoNothing()
      .returning({ id: collections.id });
    return inserted.length === 0 ? 'handle_taken' : 'saved';
  }

  async save(
    id: Uuid,
    expectedVersion: number,
    state: CollectionState,
    now: Date,
  ): Promise<CollectionSaveOutcome> {
    try {
      // In a savepoint: a handle another collection took meanwhile fails this statement alone.
      const updated = await this.tx.transaction((savepoint) =>
        savepoint
          .update(collections)
          .set({ ...columnsOf(state), version: sql`${collections.version} + 1`, updatedAt: now })
          .where(
            and(
              this.ofStore(collections.storeId),
              eq(collections.id, id),
              eq(collections.version, expectedVersion),
            ),
          )
          .returning({ id: collections.id }),
      );
      return updated.length === 0 ? 'version_conflict' : 'saved';
    } catch (error) {
      if (violates(error, HANDLE_KEY)) return 'handle_taken';
      throw error;
    }
  }

  async delete(id: Uuid, expectedVersion: number): Promise<boolean> {
    // Its memberships go with it (`on delete cascade`).
    const deleted = await this.tx
      .delete(collections)
      .where(
        and(
          this.ofStore(collections.storeId),
          eq(collections.id, id),
          eq(collections.version, expectedVersion),
        ),
      )
      .returning({ id: collections.id });
    return deleted.length > 0;
  }

  async setProducts(
    id: Uuid,
    expectedVersion: number,
    productIds: readonly Uuid[],
    now: Date,
  ): Promise<boolean> {
    const moved = await this.tx
      .update(collections)
      .set({ version: sql`${collections.version} + 1`, updatedAt: now })
      .where(
        and(
          this.ofStore(collections.storeId),
          eq(collections.id, id),
          eq(collections.version, expectedVersion),
          eq(collections.kind, 'manual'),
        ),
      )
      .returning({ id: collections.id });
    if (moved.length === 0) return false;
    await this.tx
      .delete(collectionProducts)
      .where(
        and(this.ofStore(collectionProducts.storeId), eq(collectionProducts.collectionId, id)),
      );
    for (const [chunkIndex, chunk] of chunks(productIds).entries()) {
      await this.tx.insert(collectionProducts).values(
        chunk.map((productId, index) => ({
          storeId: this.storeId,
          collectionId: id,
          productId,
          source: 'manual' as const,
          position: chunkIndex * CHUNK + index + 1,
          createdAt: now,
        })),
      );
    }
    return true;
  }

  async liveProducts(ids: readonly Uuid[]): Promise<ReadonlySet<Uuid>> {
    if (ids.length === 0) return new Set();
    const rows = await this.tx
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          this.ofStore(products.storeId),
          inArray(products.id, [...ids]),
          isNull(products.deletedAt),
        ),
      );
    return new Set(rows.map(({ id }) => id as Uuid));
  }

  async products(query: CollectionProductsQuery): Promise<readonly CollectionProductRecord[]> {
    const { value, direction, cast } = productSort(query.sortOrder);
    const operator = direction === 'asc' ? sql`>` : sql`<`;
    const order = direction === 'asc' ? sql`asc` : sql`desc`;
    const after =
      query.after === null
        ? sql``
        : sql`and (${value}, p.id) ${operator} (${query.after.value}::${cast}, ${query.after.id}::uuid)`;
    const result = await this.tx.execute<{
      id: string;
      title: string;
      handle: string;
      status: ProductStatus;
      position: number | null;
      sort_value: string | number | Date;
    }>(sql`
      select p.id, p.title, p.handle, p.status, cp.position, ${value} as sort_value
      from tenant.collection_products cp
      join tenant.products p on p.store_id = cp.store_id and p.id = cp.product_id
      where cp.store_id = ${this.storeId} and cp.collection_id = ${query.collectionId}
        and p.deleted_at is null ${query.activeOnly === true ? sql`and p.status = 'active'` : sql``}
        ${after}
      order by sort_value ${order}, p.id ${order}
      limit ${query.limit}`);
    return result.rows.map((row) => ({
      id: row.id as Uuid,
      title: row.title,
      handle: row.handle,
      status: row.status,
      position: row.position,
      sortValue:
        row.sort_value instanceof Date
          ? row.sort_value.toISOString()
          : typeof row.sort_value === 'number'
            ? row.sort_value
            : query.sortOrder.startsWith('price')
              ? Number(row.sort_value)
              : row.sort_value,
    }));
  }

  async imageUses(mediaId: Uuid): Promise<number> {
    const [row] = await this.tx
      .select({ count: count() })
      .from(collections)
      .where(and(this.ofStore(collections.storeId), eq(collections.imageMediaId, mediaId)));
    return row?.count ?? 0;
  }

  async releaseImage(mediaId: Uuid, now: Date): Promise<readonly CollectionRef[]> {
    const rows = await this.tx
      .update(collections)
      .set({ imageMediaId: null, version: sql`${collections.version} + 1`, updatedAt: now })
      .where(and(this.ofStore(collections.storeId), eq(collections.imageMediaId, mediaId)))
      .returning(REF);
    return rows.map(refOf);
  }

  async matchingCollections(): Promise<readonly MatchingCollection[]> {
    const rows = await this.tx
      .select()
      .from(collections)
      .where(and(this.ofStore(collections.storeId), eq(collections.kind, 'automated')))
      .orderBy(asc(collections.id))
      .for('share');
    return rows.map(matchingOf);
  }

  async lockForRebuild(id: Uuid): Promise<MatchingCollection | null> {
    const [row] = await this.tx
      .select()
      .from(collections)
      .where(
        and(
          this.ofStore(collections.storeId),
          eq(collections.id, id),
          eq(collections.kind, 'automated'),
        ),
      )
      .for('update');
    return row === undefined ? null : matchingOf(row);
  }

  async #subjects(
    rows: readonly (typeof products.$inferSelect)[],
  ): Promise<readonly ProductSubject[]> {
    if (rows.length === 0) return [];
    const variants = await this.tx
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        priceAmount: productVariants.priceAmount,
        tracked: productVariants.inventoryTracked,
      })
      .from(productVariants)
      .where(
        and(
          this.ofStore(productVariants.storeId),
          inArray(
            productVariants.productId,
            rows.map(({ id }) => id),
          ),
          isNull(productVariants.deletedAt),
        ),
      );
    const byProduct = new Map<string, ProductSubject['variants'][number][]>();
    for (const variant of variants) {
      const list = byProduct.get(variant.productId) ?? [];
      list.push({
        id: variant.id as Uuid,
        priceAmount: variant.priceAmount,
        tracked: variant.tracked,
      });
      byProduct.set(variant.productId, list);
    }
    return rows.map((row) => ({
      id: row.id as Uuid,
      title: row.title,
      vendor: row.vendor,
      productType: row.productType,
      tags: row.tags,
      variants: byProduct.get(row.id) ?? [],
    }));
  }

  async lockSubject(productId: Uuid): Promise<ProductSubject | null> {
    const rows = await this.tx
      .select()
      .from(products)
      .where(
        and(this.ofStore(products.storeId), eq(products.id, productId), isNull(products.deletedAt)),
      )
      .for('update');
    const [subject] = await this.#subjects(rows);
    return subject ?? null;
  }

  async subjects(after: Uuid | null, limit: number): Promise<readonly ProductSubject[]> {
    const rows = await this.tx
      .select()
      .from(products)
      .where(
        and(
          this.ofStore(products.storeId),
          isNull(products.deletedAt),
          after === null ? undefined : gt(products.id, after),
        ),
      )
      .orderBy(asc(products.id))
      .limit(limit);
    return this.#subjects(rows);
  }

  async productOfVariant(variantId: Uuid): Promise<Uuid | null> {
    const [row] = await this.tx
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .where(and(this.ofStore(productVariants.storeId), eq(productVariants.id, variantId)))
      .limit(1);
    return row === undefined ? null : (row.productId as Uuid);
  }

  async matchedCollectionsOf(productId: Uuid): Promise<ReadonlySet<Uuid>> {
    const rows = await this.tx
      .select({ id: collectionProducts.collectionId })
      .from(collectionProducts)
      .where(
        and(
          this.ofStore(collectionProducts.storeId),
          eq(collectionProducts.productId, productId),
          eq(collectionProducts.source, 'rule'),
        ),
      );
    return new Set(rows.map(({ id }) => id as Uuid));
  }

  async matchedProducts(collectionId: Uuid): Promise<ReadonlySet<Uuid>> {
    const rows = await this.tx
      .select({ id: collectionProducts.productId })
      .from(collectionProducts)
      .where(
        and(
          this.ofStore(collectionProducts.storeId),
          eq(collectionProducts.collectionId, collectionId),
          eq(collectionProducts.source, 'rule'),
        ),
      );
    return new Set(rows.map(({ id }) => id as Uuid));
  }

  async addMatches(collectionId: Uuid, productIds: readonly Uuid[], now: Date): Promise<void> {
    for (const chunk of chunks(productIds)) {
      await this.tx
        .insert(collectionProducts)
        .values(
          chunk.map((productId) => ({
            storeId: this.storeId,
            collectionId,
            productId,
            source: 'rule' as const,
            position: null,
            createdAt: now,
          })),
        )
        .onConflictDoNothing();
    }
  }

  async removeMatches(collectionId: Uuid, productIds: readonly Uuid[]): Promise<void> {
    for (const chunk of chunks(productIds)) {
      await this.tx
        .delete(collectionProducts)
        .where(
          and(
            this.ofStore(collectionProducts.storeId),
            eq(collectionProducts.collectionId, collectionId),
            eq(collectionProducts.source, 'rule'),
            inArray(collectionProducts.productId, chunk),
          ),
        );
    }
  }

  async removeProduct(productId: Uuid): Promise<readonly CollectionRef[]> {
    const left = await this.tx
      .delete(collectionProducts)
      .where(
        and(this.ofStore(collectionProducts.storeId), eq(collectionProducts.productId, productId)),
      )
      .returning({ collectionId: collectionProducts.collectionId });
    if (left.length === 0) return [];
    const rows = await this.tx
      .select(REF)
      .from(collections)
      .where(
        and(
          this.ofStore(collections.storeId),
          inArray(
            collections.id,
            left.map(({ collectionId }) => collectionId),
          ),
        ),
      )
      .orderBy(asc(collections.id));
    return rows.map(refOf);
  }

  async markMatched(collectionId: Uuid, revision: number): Promise<void> {
    await this.tx
      .update(collections)
      .set({ membershipRevision: revision })
      .where(and(this.ofStore(collections.storeId), eq(collections.id, collectionId)));
  }

  async markAllStale(): Promise<readonly CollectionRef[]> {
    const rows = await this.tx
      .update(collections)
      .set({ membershipRevision: 0 })
      .where(and(this.ofStore(collections.storeId), eq(collections.kind, 'automated')))
      .returning(REF);
    return rows.map(refOf);
  }
}

/** A repository of the open unit's store, per use; outside a unit of work it throws. */
export function collectionRepositoryOf(
  units: Pick<UnitOfWork, 'scope'>,
): () => CollectionRepository {
  return () => new PostgresCollectionRepository(units.scope);
}
