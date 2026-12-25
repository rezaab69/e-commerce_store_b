// The abandoned ones of `tenant.carts` (CHK-010; data model §6), in the open unit of work of a store.
import type { Uuid } from '@sb/core';
import { cartLines, carts } from '@sb/db';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
} from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  AbandonedCartRecord,
  AbandonedCartRepository,
  RecoveryEmail,
} from '../application/abandoned.ts';
import type { CheckoutAddress } from '../domain/checkout.ts';

type CartRow = typeof carts.$inferSelect;

function nameOf({ billingAddress, shippingAddress }: CartRow): string {
  // Verified boundary: only this module writes these documents, in this shape.
  const address = (billingAddress ?? shippingAddress) as CheckoutAddress | null;
  return address === null ? '' : `${address.firstName} ${address.lastName}`.trim();
}

class PostgresAbandonedCarts extends TenantRepository implements AbandonedCartRepository {
  async mark(
    { after, until }: { readonly after: Date; readonly until: Date },
    limit: number,
    now: Date,
  ): Promise<readonly Uuid[]> {
    const found = await this.tx
      .select({ id: carts.id })
      .from(carts)
      .where(
        and(
          this.ofStore(carts.storeId),
          gt(carts.expiresAt, after),
          lte(carts.expiresAt, until),
          eq(carts.status, 'active'),
          eq(carts.isPrepared, false),
          isNotNull(carts.email),
          isNull(carts.abandonedNotifiedAt),
          exists(
            this.tx
              .select({ id: cartLines.id })
              .from(cartLines)
              .where(and(this.ofStore(cartLines.storeId), eq(cartLines.cartId, carts.id))),
          ),
        ),
      )
      .orderBy(asc(carts.expiresAt))
      .limit(limit)
      // One a shopper is changing right now is not abandoned.
      .for('update', { skipLocked: true });
    if (found.length === 0) return [];
    const ids = found.map(({ id }) => id as Uuid);
    await this.tx
      .update(carts)
      .set({ abandonedNotifiedAt: now })
      .where(and(this.ofStore(carts.storeId), inArray(carts.id, ids)));
    return ids;
  }

  async find(id: Uuid, now: Date): Promise<AbandonedCartRecord | null> {
    const rows = await this.tx
      .select()
      .from(carts)
      .where(
        and(this.ofStore(carts.storeId), eq(carts.id, id), isNotNull(carts.abandonedNotifiedAt)),
      );
    return (await this.#withLines(rows, now))[0] ?? null;
  }

  async list(
    { limit, after, status }: Parameters<AbandonedCartRepository['list']>[0],
    now: Date,
  ): Promise<readonly AbandonedCartRecord[]> {
    const completed = eq(carts.status, 'completed');
    const rows = await this.tx
      .select()
      .from(carts)
      .where(
        and(
          this.ofStore(carts.storeId),
          isNotNull(carts.abandonedNotifiedAt),
          status === 'open' ? ne(carts.status, 'completed') : undefined,
          status === 'completed' ? and(completed, isNull(carts.recoveryOpenedAt)) : undefined,
          status === 'recovered' ? and(completed, isNotNull(carts.recoveryOpenedAt)) : undefined,
          after === null
            ? undefined
            : or(
                lt(carts.abandonedNotifiedAt, after.at),
                and(eq(carts.abandonedNotifiedAt, after.at), lt(carts.id, after.id)),
              ),
        ),
      )
      .orderBy(desc(carts.abandonedNotifiedAt), desc(carts.id))
      .limit(limit);
    return this.#withLines(rows, now);
  }

  async setRecoveryEmail(id: Uuid, status: RecoveryEmail): Promise<void> {
    await this.tx
      .update(carts)
      .set({ recoveryEmail: status })
      .where(and(this.ofStore(carts.storeId), eq(carts.id, id)));
  }

  async setRecoveryToken(id: Uuid, hash: string): Promise<void> {
    await this.tx
      .update(carts)
      .set({ recoveryTokenHash: hash })
      .where(and(this.ofStore(carts.storeId), eq(carts.id, id)));
  }

  async #withLines(rows: readonly CartRow[], now: Date): Promise<readonly AbandonedCartRecord[]> {
    if (rows.length === 0) return [];
    const lines = await this.tx
      .select({
        cartId: cartLines.cartId,
        title: cartLines.productTitle,
        variantTitle: cartLines.variantTitle,
        quantity: cartLines.quantity,
        unitAmount: cartLines.seenPriceAmount,
      })
      .from(cartLines)
      .where(
        and(
          this.ofStore(cartLines.storeId),
          inArray(
            cartLines.cartId,
            rows.map(({ id }) => id),
          ),
        ),
      )
      .orderBy(asc(cartLines.position), asc(cartLines.id));
    const byCart = Map.groupBy(lines, ({ cartId }) => cartId);
    return rows.map((row) => ({
      id: row.id as Uuid,
      email: row.email ?? '',
      customerName: nameOf(row),
      marketingOptIn: row.marketingOptIn,
      currencyCode: row.currencyCode,
      discountCodes: row.discountCodes,
      isCompleted: row.status === 'completed',
      isLive: row.status === 'active' && row.expiresAt > now,
      lines: (byCart.get(row.id) ?? []).map(({ title, variantTitle, quantity, unitAmount }) => ({
        title,
        variantTitle,
        quantity,
        unitAmount,
      })),
      recoveryEmail: row.recoveryEmail,
      openedAt: row.recoveryOpenedAt,
      // Selected by it being there.
      abandonedAt: row.abandonedNotifiedAt ?? now,
      changedAt: row.updatedAt,
    }));
  }
}

export function abandonedCartsOf(units: Pick<UnitOfWork, 'scope'>): () => AbandonedCartRepository {
  return () => new PostgresAbandonedCarts(units.scope);
}
