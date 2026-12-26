// The catalog's variants as other modules need them (P2-WP3): whether inventory tracks a variant and
// what it does at zero stock, which belong to the variant and change with its product. Read in the
// open unit of work, through a tenant repository, so the store filter and row-level security apply.
import type { Uuid } from '@sb/core';
import { products, productVariants } from '@sb/db';
import { and, eq, gt, inArray, isNotNull, isNull, ne } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';

export interface VariantStockSettings {
  readonly id: Uuid;
  readonly productId: Uuid;
  readonly tracked: boolean;
  readonly policy: 'deny' | 'continue';
}

/** What people call a variant (the inventory table, P2.6.4). */
export interface VariantLabel {
  readonly productId: Uuid;
  readonly productTitle: string;
  readonly title: string;
  readonly sku: string | null;
}

class VariantReader extends TenantRepository {
  async settings(
    variantIds: readonly Uuid[],
    lock: boolean,
  ): Promise<ReadonlyMap<Uuid, VariantStockSettings>> {
    if (variantIds.length === 0) return new Map();
    const query = this.tx
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        tracked: productVariants.inventoryTracked,
        policy: productVariants.inventoryPolicy,
      })
      .from(productVariants)
      .where(
        and(
          this.ofStore(productVariants.storeId),
          inArray(productVariants.id, [...variantIds]),
          isNull(productVariants.deletedAt),
        ),
      )
      .orderBy(productVariants.id);
    const rows = await (lock ? query.for('share') : query);
    return new Map(
      rows.map((row) => [
        row.id as Uuid,
        { ...row, id: row.id as Uuid, productId: row.productId as Uuid },
      ]),
    );
  }

  async labels(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, VariantLabel>> {
    if (variantIds.length === 0) return new Map();
    const rows = await this.tx
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        productTitle: products.title,
        title: productVariants.title,
        sku: productVariants.sku,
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
        and(
          this.ofStore(productVariants.storeId),
          inArray(productVariants.id, [...variantIds]),
          isNull(productVariants.deletedAt),
          isNull(products.deletedAt),
        ),
      );
    return new Map(
      rows.map(({ id, productId, ...label }) => [
        id as Uuid,
        { ...label, productId: productId as Uuid },
      ]),
    );
  }

  async watched(
    after: Uuid | null,
    limit: number,
  ): Promise<readonly { readonly id: Uuid; readonly threshold: number }[]> {
    const rows = await this.tx
      .select({ id: productVariants.id, threshold: productVariants.lowStockThreshold })
      .from(productVariants)
      .innerJoin(
        products,
        and(
          eq(products.storeId, productVariants.storeId),
          eq(products.id, productVariants.productId),
        ),
      )
      .where(
        and(
          this.ofStore(productVariants.storeId),
          after === null ? undefined : gt(productVariants.id, after),
          eq(productVariants.inventoryTracked, true),
          isNotNull(productVariants.lowStockThreshold),
          isNull(productVariants.deletedAt),
          isNull(products.deletedAt),
          ne(products.status, 'archived'),
        ),
      )
      .orderBy(productVariants.id)
      .limit(limit);
    return rows.map(({ id, threshold }) => ({ id: id as Uuid, threshold: threshold ?? 0 }));
  }

  async idsBySku(skus: readonly string[]): Promise<ReadonlyMap<string, readonly Uuid[]>> {
    if (skus.length === 0) return new Map();
    const rows = await this.tx
      .select({ id: productVariants.id, sku: productVariants.sku })
      .from(productVariants)
      .innerJoin(
        products,
        and(
          eq(products.storeId, productVariants.storeId),
          eq(products.id, productVariants.productId),
        ),
      )
      .where(
        and(
          this.ofStore(productVariants.storeId),
          inArray(productVariants.sku, [...skus]),
          isNull(productVariants.deletedAt),
          isNull(products.deletedAt),
        ),
      )
      .orderBy(productVariants.id);
    const found = new Map<string, Uuid[]>();
    for (const { id, sku } of rows) {
      if (sku === null) continue;
      found.set(sku, [...(found.get(sku) ?? []), id as Uuid]);
    }
    return found;
  }

  async idsOfProduct(productId: Uuid, includeRemoved: boolean): Promise<readonly Uuid[]> {
    const rows = await this.tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .innerJoin(
        products,
        and(
          eq(products.storeId, productVariants.storeId),
          eq(products.id, productVariants.productId),
        ),
      )
      .where(
        and(
          this.ofStore(productVariants.storeId),
          eq(productVariants.productId, productId),
          isNull(products.deletedAt),
          includeRemoved ? undefined : isNull(productVariants.deletedAt),
        ),
      )
      .orderBy(productVariants.id);
    return rows.map(({ id }) => id as Uuid);
  }
}

/** Reads variants of the open unit's store; outside a unit of work it throws. */
export class CatalogVariants {
  readonly #units: UnitOfWork;

  constructor(units: UnitOfWork) {
    this.#units = units;
  }

  /**
   * The live variants among `variantIds`, missing ones left out. With `lock`, they stay locked
   * against change (`FOR SHARE`) until the unit ends, so their policy holds while stock changes.
   */
  settings(
    variantIds: readonly Uuid[],
    options: { readonly lock: boolean },
  ): Promise<ReadonlyMap<Uuid, VariantStockSettings>> {
    return new VariantReader(this.#units.scope).settings(variantIds, options.lock);
  }

  /** The live variants among `variantIds` with their product's title, their title and SKU. */
  labels(variantIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, VariantLabel>> {
    return new VariantReader(this.#units.scope).labels(variantIds);
  }

  /** The tracked variants with a low-stock threshold, archived products aside (INV-005). */
  watched(
    after: Uuid | null,
    limit: number,
  ): Promise<readonly { readonly id: Uuid; readonly threshold: number }[]> {
    return new VariantReader(this.#units.scope).watched(after, limit);
  }

  /** The live variants of live products with each SKU, exactly as written (P2-WP7). */
  idsBySku(skus: readonly string[]): Promise<ReadonlyMap<string, readonly Uuid[]>> {
    return new VariantReader(this.#units.scope).idsBySku(skus);
  }

  /**
   * The variants of a product that is not deleted, in identifier order; with `includeRemoved`,
   * also those that left it. None for a product that does not exist.
   */
  idsOfProduct(
    productId: Uuid,
    options: { readonly includeRemoved: boolean },
  ): Promise<readonly Uuid[]> {
    return new VariantReader(this.#units.scope).idsOfProduct(productId, options.includeRemoved);
  }
}
