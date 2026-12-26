// `tenant.customer_segments` (data model §5), in the open unit of work of a store, and who is in a
// segment: asked of `tenant.customers` with the conditions as SQL.
import type { Uuid } from '@sb/core';
import { customers, customerSegments } from '@sb/db';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { containing } from '../../../runtime/database/like.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import { violatesUnique } from '../../../runtime/database/unique-violation.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { SegmentListQuery, SegmentRepository } from '../application/ports.ts';
import type { Segment, SegmentCondition, SegmentFilter } from '../domain/segment.ts';
import { segmentSql } from './segment-conditions.ts';

const NAME_KEY = 'customer_segments_store_id_name_key';

function segmentOf(row: typeof customerSegments.$inferSelect): Segment {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds, and the conditions were
    // checked by the contract before they were written.
    id: row.id as Uuid,
    name: row.name,
    match: row.match,
    conditions: row.conditions as readonly SegmentCondition[],
    customersCount: row.customersCount,
    countedAt: row.countedAt,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

class PostgresSegmentRepository extends TenantRepository implements SegmentRepository {
  async list(query: SegmentListQuery): Promise<readonly Segment[]> {
    const { field, direction } = query.sort;
    const sort = [
      field === 'name' ? customerSegments.name : customerSegments.createdAt,
      customerSegments.id,
    ];
    const rows = await this.tx
      .select()
      .from(customerSegments)
      .where(
        and(
          this.ofStore(customerSegments.storeId),
          keysetAfter(
            sort,
            direction,
            query.after === null ? null : [query.after.value, query.after.id],
          ),
          query.search === null
            ? undefined
            : sql`${customerSegments.name}::text ilike ${containing(query.search)}`,
        ),
      )
      .orderBy(...keysetOrder(sort, direction))
      .limit(query.limit);
    return rows.map(segmentOf);
  }

  async all(): Promise<readonly Segment[]> {
    const rows = await this.tx
      .select()
      .from(customerSegments)
      .where(this.ofStore(customerSegments.storeId))
      .orderBy(asc(customerSegments.id));
    return rows.map(segmentOf);
  }

  size(): Promise<number> {
    return this.tx.$count(customerSegments, this.ofStore(customerSegments.storeId));
  }

  async find(id: Uuid, { lock }: { readonly lock: boolean }): Promise<Segment | null> {
    const query = this.tx
      .select()
      .from(customerSegments)
      .where(and(this.ofStore(customerSegments.storeId), eq(customerSegments.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    return row === undefined ? null : segmentOf(row);
  }

  async byIds(ids: readonly Uuid[]): Promise<readonly Segment[]> {
    if (ids.length === 0) return [];
    const rows = await this.tx
      .select()
      .from(customerSegments)
      .where(and(this.ofStore(customerSegments.storeId), inArray(customerSegments.id, [...ids])));
    return rows.map(segmentOf);
  }

  async insert(segment: Segment): Promise<boolean> {
    const inserted = await this.tx
      .insert(customerSegments)
      .values({ ...segment, conditions: [...segment.conditions], storeId: this.storeId })
      .onConflictDoNothing({ target: [customerSegments.storeId, customerSegments.name] })
      .returning({ id: customerSegments.id });
    return inserted.length === 1;
  }

  async update({ id, name, match, conditions, ...segment }: Segment): Promise<boolean> {
    const { customersCount, countedAt, version, updatedAt } = segment;
    try {
      // A savepoint: a segment that takes the name at this very moment fails only this statement.
      await this.tx.transaction(async (savepoint) => {
        await savepoint
          .update(customerSegments)
          .set({
            name,
            match,
            conditions: [...conditions],
            customersCount,
            countedAt,
            version,
            updatedAt,
          })
          .where(and(this.ofStore(customerSegments.storeId), eq(customerSegments.id, id)));
      });
      return true;
    } catch (error) {
      if (violatesUnique(error, NAME_KEY)) return false;
      throw error;
    }
  }

  async setCount(id: Uuid, count: number, now: Date): Promise<void> {
    await this.tx
      .update(customerSegments)
      .set({ customersCount: count, countedAt: now })
      .where(and(this.ofStore(customerSegments.storeId), eq(customerSegments.id, id)));
  }

  async delete(id: Uuid): Promise<boolean> {
    try {
      await this.tx.transaction(async (savepoint) => {
        await savepoint
          .delete(customerSegments)
          .where(and(this.ofStore(customerSegments.storeId), eq(customerSegments.id, id)));
      });
      return true;
    } catch (error) {
      if (isReferred(error)) return false;
      throw error;
    }
  }

  #matching(filter: SegmentFilter, now: Date) {
    return and(
      this.ofStore(customers.storeId),
      ne(customers.state, 'erased'),
      segmentSql(filter, now),
    );
  }

  count(filter: SegmentFilter, now: Date): Promise<number> {
    return this.tx.$count(customers, this.#matching(filter, now));
  }

  async includes(filter: SegmentFilter, customerId: Uuid, now: Date): Promise<boolean> {
    const [row] = await this.tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(this.#matching(filter, now), eq(customers.id, customerId)));
    return row !== undefined;
  }
}

/** Whether a foreign key of another table holds the row. */
function isReferred(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return ('code' in error && error.code === '23503') || isReferred(error.cause);
}

export function segmentRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => SegmentRepository {
  return () => new PostgresSegmentRepository(units.scope);
}
