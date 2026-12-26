// `tenant.carts` and `tenant.cart_lines` (data model §6), in the open unit of work of a store. A
// change locks the cart's row (`FOR UPDATE`) before it reads the lines, so that changes to one cart
// are serialized; its lines go with it when it is deleted.
import type { Uuid } from '@sb/core';
import { cartLines, carts } from '@sb/db';
import { and, asc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  CartAttribution,
  CartChange,
  CartRecord,
  CartRepository,
  FixedShipping,
  SeenState,
} from '../application/ports.ts';
import type { CartLineRecord, CartProperty, CustomItem } from '../domain/cart.ts';
import type { CheckoutAddress, CheckoutSnapshot } from '../domain/checkout.ts';

type CartRow = typeof carts.$inferSelect;
type LineRow = typeof cartLines.$inferSelect;

function cartOf(row: CartRow): CartRecord {
  // Verified boundary: identifiers are the UUIDs the database holds.
  return {
    id: row.id as Uuid,
    tokenHash: row.tokenHash,
    // Verified boundary: a customer's identifier is a UUID.
    customerId: row.customerId as Uuid | null,
    email: row.email,
    phone: row.phone ?? '',
    // Verified boundary: only this module writes these documents, in these shapes.
    shippingAddress: row.shippingAddress as CheckoutAddress | null,
    billingAddress: row.billingAddress as CheckoutAddress | null,
    shippingRateCode: (row.shippingRate as { readonly code: string } | null)?.code ?? null,
    marketingOptIn: row.marketingOptIn,
    checkoutStartedAt: row.checkoutStartedAt,
    recoveryTokenHash: row.recoveryTokenHash,
    recoveryOpenedAt: row.recoveryOpenedAt,
    snapshot: row.checkoutSnapshot as CheckoutSnapshot | null,
    status: row.status,
    currencyCode: row.currencyCode,
    discountCodes: row.discountCodes,
    note: row.note,
    attributes: row.attributes,
    attribution: row.attribution as CartAttribution | null,
    isPrepared: row.isPrepared,
    fixedShipping: row.fixedShipping as FixedShipping | null,
    version: row.version,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function lineOf(row: LineRow): CartLineRecord {
  return {
    id: row.id as Uuid,
    variantId: row.variantId as Uuid,
    quantity: row.quantity,
    properties: row.properties,
    position: row.position,
    seenPriceAmount: row.seenPriceAmount,
    seenAvailable: row.seenAvailable,
    productTitle: row.productTitle,
    variantTitle: row.variantTitle,
    fixedPriceAmount: row.fixedPriceAmount,
    // Verified boundary: only this module writes the document.
    custom: row.custom as CustomItem | null,
  };
}

/** Plain objects for `jsonb`: names and values only, in their order. */
function propertiesOf(list: readonly CartProperty[]): CartProperty[] {
  return list.map(({ name, value }) => ({ name, value }));
}

class PostgresCartRepository extends TenantRepository implements CartRepository {
  async find(id: Uuid, { lock }: { readonly lock: boolean }): Promise<CartRecord | null> {
    const query = this.tx
      .select()
      .from(carts)
      .where(and(this.ofStore(carts.storeId), eq(carts.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    return row === undefined ? null : cartOf(row);
  }

  async claimable(customerId: Uuid, deviceCartId: Uuid | null): Promise<readonly CartRecord[]> {
    const rows = await this.tx
      .select()
      .from(carts)
      .where(
        and(
          this.ofStore(carts.storeId),
          eq(carts.status, 'active'),
          // Staff filled those for one order: they are no one's basket.
          eq(carts.isPrepared, false),
          or(
            eq(carts.customerId, customerId),
            deviceCartId === null ? undefined : eq(carts.id, deviceCartId),
          ),
        ),
      )
      .orderBy(asc(carts.id))
      .for('update');
    return rows
      .map(cartOf)
      .toSorted((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime());
  }

  async deleteCart(id: Uuid): Promise<void> {
    await this.tx.delete(carts).where(and(this.ofStore(carts.storeId), eq(carts.id, id)));
  }

  async lines(cartId: Uuid): Promise<readonly CartLineRecord[]> {
    const rows = await this.tx
      .select()
      .from(cartLines)
      .where(and(this.ofStore(cartLines.storeId), eq(cartLines.cartId, cartId)))
      .orderBy(asc(cartLines.position), asc(cartLines.id));
    return rows.map(lineOf);
  }

  async insertCart(record: CartRecord): Promise<void> {
    await this.tx.insert(carts).values({
      id: record.id,
      storeId: this.storeId,
      tokenHash: record.tokenHash,
      customerId: record.customerId,
      status: record.status,
      currencyCode: record.currencyCode,
      discountCodes: [...record.discountCodes],
      note: record.note,
      attributes: propertiesOf(record.attributes),
      email: record.email,
      phone: record.phone,
      shippingAddress: record.shippingAddress,
      billingAddress: record.billingAddress,
      isPrepared: record.isPrepared,
      fixedShipping: record.fixedShipping,
      recoveryTokenHash: record.recoveryTokenHash,
      version: record.version,
      expiresAt: record.expiresAt,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  async updateCart(id: Uuid, change: CartChange): Promise<void> {
    await this.tx
      .update(carts)
      .set({
        ...(change.tokenHash === undefined ? {} : { tokenHash: change.tokenHash }),
        ...(change.customerId === undefined ? {} : { customerId: change.customerId }),
        ...(change.fixedShipping === undefined ? {} : { fixedShipping: change.fixedShipping }),
        ...(change.discountCodes === undefined ? {} : { discountCodes: [...change.discountCodes] }),
        ...(change.note === undefined ? {} : { note: change.note }),
        ...(change.attributes === undefined ? {} : { attributes: propertiesOf(change.attributes) }),
        ...(change.email === undefined ? {} : { email: change.email }),
        ...(change.phone === undefined ? {} : { phone: change.phone }),
        ...(change.shippingAddress === undefined
          ? {}
          : { shippingAddress: change.shippingAddress }),
        ...(change.billingAddress === undefined ? {} : { billingAddress: change.billingAddress }),
        ...(change.shippingRateCode === undefined
          ? {}
          : {
              shippingRate:
                change.shippingRateCode === null ? null : { code: change.shippingRateCode },
            }),
        ...(change.marketingOptIn === undefined ? {} : { marketingOptIn: change.marketingOptIn }),
        ...(change.checkoutStartedAt === undefined
          ? {}
          : { checkoutStartedAt: change.checkoutStartedAt }),
        version: change.version,
        expiresAt: change.expiresAt,
        updatedAt: change.updatedAt,
      })
      .where(and(this.ofStore(carts.storeId), eq(carts.id, id)));
  }

  async lock(id: Uuid, snapshot: CheckoutSnapshot, until: Date): Promise<void> {
    await this.tx
      .update(carts)
      .set({ status: 'locked', checkoutSnapshot: snapshot, lockedUntil: until })
      .where(and(this.ofStore(carts.storeId), eq(carts.id, id), eq(carts.status, 'active')));
  }

  async unlock(id: Uuid): Promise<void> {
    await this.tx
      .update(carts)
      .set({ status: 'active', checkoutSnapshot: null, lockedUntil: null })
      .where(and(this.ofStore(carts.storeId), eq(carts.id, id), eq(carts.status, 'locked')));
  }

  async complete(id: Uuid, now: Date): Promise<void> {
    await this.tx
      .update(carts)
      .set({
        status: 'completed',
        checkoutSnapshot: null,
        lockedUntil: null,
        completedAt: now,
        updatedAt: now,
      })
      .where(and(this.ofStore(carts.storeId), eq(carts.id, id)));
  }

  async overdue(
    before: Date,
    limit: number,
  ): Promise<readonly { readonly cartId: Uuid; readonly paymentSessionId: Uuid }[]> {
    const rows = await this.tx
      .select({ id: carts.id, snapshot: carts.checkoutSnapshot })
      .from(carts)
      .where(
        and(this.ofStore(carts.storeId), eq(carts.status, 'locked'), lt(carts.lockedUntil, before)),
      )
      .orderBy(asc(carts.lockedUntil))
      .limit(limit);
    return rows.map(({ id, snapshot }) => ({
      cartId: id as Uuid,
      paymentSessionId: (snapshot as CheckoutSnapshot).paymentSessionId,
    }));
  }

  async touch(id: Uuid, expiresAt: Date): Promise<void> {
    await this.tx
      .update(carts)
      .set({ expiresAt })
      .where(and(this.ofStore(carts.storeId), eq(carts.id, id)));
  }

  async opened(id: Uuid, now: Date): Promise<void> {
    await this.tx
      .update(carts)
      .set({ recoveryOpenedAt: now })
      .where(and(this.ofStore(carts.storeId), eq(carts.id, id)));
  }

  async setLinkToken(id: Uuid, hash: string): Promise<void> {
    await this.tx
      .update(carts)
      .set({ recoveryTokenHash: hash })
      .where(and(this.ofStore(carts.storeId), eq(carts.id, id)));
  }

  async insertLine(cartId: Uuid, line: CartLineRecord, now: Date): Promise<void> {
    await this.tx.insert(cartLines).values({
      id: line.id,
      storeId: this.storeId,
      cartId,
      variantId: line.variantId,
      quantity: line.quantity,
      properties: propertiesOf(line.properties),
      position: line.position,
      seenPriceAmount: line.seenPriceAmount,
      seenAvailable: line.seenAvailable,
      productTitle: line.productTitle,
      variantTitle: line.variantTitle,
      fixedPriceAmount: line.fixedPriceAmount,
      custom: line.custom,
      createdAt: now,
      updatedAt: now,
    });
  }

  async updateLine(
    lineId: Uuid,
    change: { readonly quantity?: number; readonly properties?: readonly CartProperty[] },
    now: Date,
  ): Promise<void> {
    await this.tx
      .update(cartLines)
      .set({
        ...(change.quantity === undefined ? {} : { quantity: change.quantity }),
        ...(change.properties === undefined ? {} : { properties: propertiesOf(change.properties) }),
        updatedAt: now,
      })
      .where(and(this.ofStore(cartLines.storeId), eq(cartLines.id, lineId)));
  }

  async deleteLine(lineId: Uuid): Promise<void> {
    await this.tx
      .delete(cartLines)
      .where(and(this.ofStore(cartLines.storeId), eq(cartLines.id, lineId)));
  }

  async saveSeen(seen: readonly SeenState[], now: Date): Promise<void> {
    for (const state of seen) {
      await this.tx
        .update(cartLines)
        .set({
          seenPriceAmount: state.seenPriceAmount,
          seenAvailable: state.seenAvailable,
          productTitle: state.productTitle,
          variantTitle: state.variantTitle,
          updatedAt: now,
        })
        .where(and(this.ofStore(cartLines.storeId), eq(cartLines.id, state.lineId)));
    }
  }

  async deleteExpired(now: Date, withEmailBefore: Date, limit: number): Promise<number> {
    const removable = inArray(carts.status, ['active', 'expired']);
    await this.tx
      .update(carts)
      .set({ status: 'expired' })
      .where(
        and(
          this.ofStore(carts.storeId),
          eq(carts.status, 'active'),
          isNotNull(carts.email),
          lt(carts.expiresAt, now),
        ),
      );
    const doomed = this.tx
      .select({ id: carts.id })
      .from(carts)
      .where(
        and(
          this.ofStore(carts.storeId),
          removable,
          or(
            and(isNull(carts.email), lt(carts.expiresAt, now)),
            lt(carts.expiresAt, withEmailBefore),
          ),
        ),
      )
      .limit(limit);
    const deleted = await this.tx
      .delete(carts)
      .where(and(this.ofStore(carts.storeId), inArray(carts.id, sql`(${doomed})`)))
      .returning({ id: carts.id });
    return deleted.length;
  }
}

export function cartRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => CartRepository {
  return () => new PostgresCartRepository(units.scope);
}
