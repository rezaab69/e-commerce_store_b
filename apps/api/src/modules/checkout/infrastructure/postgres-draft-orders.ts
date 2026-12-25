// `tenant.draft_orders` (data model §8), in the open unit of work of a store.
import { omit, type Uuid } from '@sb/core';
import { draftOrders } from '@sb/db';
import { and, eq, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  DraftOrderQuery,
  DraftOrderRecord,
  DraftOrderRepository,
  DraftStatus,
} from '../application/ports.ts';

function draftOf(row: typeof draftOrders.$inferSelect): DraftOrderRecord {
  return {
    ...omit(row, ['storeId']),
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    cartId: row.cartId as Uuid,
    orderId: row.orderId as Uuid | null,
    createdBy: row.createdBy as Uuid | null,
  };
}

const BY_STATUS: Readonly<Record<DraftStatus, SQL | undefined>> = {
  open: and(isNull(draftOrders.orderId), isNull(draftOrders.sentAt)),
  sent: and(isNull(draftOrders.orderId), isNotNull(draftOrders.sentAt)),
  completed: isNotNull(draftOrders.orderId),
};

class PostgresDraftOrders extends TenantRepository implements DraftOrderRepository {
  async find(id: Uuid, { lock }: { readonly lock: boolean }): Promise<DraftOrderRecord | null> {
    const query = this.tx
      .select()
      .from(draftOrders)
      .where(and(this.ofStore(draftOrders.storeId), eq(draftOrders.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    return row === undefined ? null : draftOf(row);
  }

  async findByCart(cartId: Uuid): Promise<DraftOrderRecord | null> {
    const [row] = await this.tx
      .select()
      .from(draftOrders)
      .where(and(this.ofStore(draftOrders.storeId), eq(draftOrders.cartId, cartId)));
    return row === undefined ? null : draftOf(row);
  }

  async list({ after, limit, q, status }: DraftOrderQuery): Promise<readonly DraftOrderRecord[]> {
    const sort = [draftOrders.createdAt, draftOrders.id];
    const has = (column: SQL | typeof draftOrders.email, text: string) =>
      sql`strpos(lower(${column}), lower(${text})) > 0`;
    const rows = await this.tx
      .select()
      .from(draftOrders)
      .where(
        and(
          this.ofStore(draftOrders.storeId),
          status === null ? undefined : BY_STATUS[status],
          q === null
            ? undefined
            : or(
                has(draftOrders.email, q),
                has(sql`${draftOrders.customerName}`, q),
                has(sql`'#D' || ${draftOrders.number}`, q),
              ),
          keysetAfter(sort, 'desc', after === null ? null : [after.at, after.id]),
        ),
      )
      .orderBy(...keysetOrder(sort, 'desc'))
      .limit(limit);
    return rows.map(draftOf);
  }

  async insert(draft: DraftOrderRecord): Promise<void> {
    await this.tx.insert(draftOrders).values({ ...draft, storeId: this.storeId });
  }

  async update(draft: DraftOrderRecord): Promise<void> {
    const { email, customerName, itemCount, message, sentAt, totalAmount, updatedAt, version } =
      draft;
    await this.tx
      .update(draftOrders)
      .set({ email, customerName, itemCount, message, sentAt, totalAmount, updatedAt, version })
      .where(and(this.ofStore(draftOrders.storeId), eq(draftOrders.id, draft.id)));
  }

  async placed(cartId: Uuid, orderId: Uuid, now: Date): Promise<void> {
    await this.tx
      .update(draftOrders)
      .set({ orderId, updatedAt: now, version: sql`${draftOrders.version} + 1` })
      .where(and(this.ofStore(draftOrders.storeId), eq(draftOrders.cartId, cartId)));
  }
}

export function draftOrdersOf(units: Pick<UnitOfWork, 'scope'>): () => DraftOrderRepository {
  return () => new PostgresDraftOrders(units.scope);
}
