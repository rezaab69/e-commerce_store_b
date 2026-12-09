// The catalog's variants as other modules need them (P2-WP3): whether inventory tracks a variant and
// what it does at zero stock, which belong to the variant and change with its product. Read in the
// open unit of work, through a tenant repository, so the store filter and row-level security apply.
import type { Uuid } from '@sb/core';
import { products, productVariants } from '@sb/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';

export interface VariantStockSettings {
  readonly id: Uuid;
  readonly productId: Uuid;
  readonly tracked: boolean;
  readonly policy: 'deny' | 'continue';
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
