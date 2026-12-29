// `tenant.discount_codes` and `tenant.discount_code_batches` (data model §7), in the open unit of work
// of a store. A code is used when a redemption names it: nothing else says so.
import type { Uuid } from '@sb/core';
import { discountCodeBatches, discountCodes, discountRedemptions } from '@sb/db';
import { and, asc, count, desc, eq, notExists, type SQL } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  CodeBatch,
  CountedBatch,
  DiscountCodeRepository,
  UniqueCode,
} from '../application/ports.ts';

/** Rows of one statement: PostgreSQL takes 65,535 parameters. */
const CHUNK = 5_000;

class PostgresDiscountCodes extends TenantRepository implements DiscountCodeRepository {
  #select(where: SQL | undefined) {
    return this.tx
      .select({
        id: discountCodes.id,
        discountId: discountCodes.discountId,
        code: discountCodes.code,
        usedBy: discountRedemptions.cartId,
      })
      .from(discountCodes)
      .leftJoin(
        discountRedemptions,
        and(
          eq(discountRedemptions.storeId, discountCodes.storeId),
          eq(discountRedemptions.codeId, discountCodes.id),
        ),
      )
      .where(and(this.ofStore(discountCodes.storeId), where));
  }

  async find(code: string): Promise<UniqueCode | null> {
    const [row] = await this.#select(eq(discountCodes.code, code));
    return row === undefined ? null : uniqueCodeOf(row);
  }

  async countOf(discountId: Uuid): Promise<number> {
    const [row] = await this.tx
      .select({ codes: count() })
      .from(discountCodes)
      .where(and(this.ofStore(discountCodes.storeId), eq(discountCodes.discountId, discountId)));
    return row?.codes ?? 0;
  }

  async insertBatch(batch: CodeBatch): Promise<void> {
    await this.tx.insert(discountCodeBatches).values({ ...batch, storeId: this.storeId });
  }

  async add(
    { id: batchId, discountId }: CodeBatch,
    codes: readonly { readonly id: Uuid; readonly code: string }[],
  ): Promise<number> {
    let added = 0;
    for (let start = 0; start < codes.length; start += CHUNK) {
      const rows = codes
        .slice(start, start + CHUNK)
        .map((code) => ({ ...code, storeId: this.storeId, batchId, discountId }));
      const inserted = await this.tx
        .insert(discountCodes)
        .values(rows)
        .onConflictDoNothing({ target: [discountCodes.storeId, discountCodes.code] })
        .returning({ id: discountCodes.id });
      added += inserted.length;
    }
    return added;
  }

  async batches(discountId: Uuid): Promise<readonly CountedBatch[]> {
    const rows = await this.tx
      .select({
        id: discountCodeBatches.id,
        discountId: discountCodeBatches.discountId,
        prefix: discountCodeBatches.prefix,
        createdAt: discountCodeBatches.createdAt,
        codes: count(discountCodes.id),
        used: count(discountRedemptions.id),
      })
      .from(discountCodeBatches)
      .leftJoin(
        discountCodes,
        and(
          eq(discountCodes.storeId, discountCodeBatches.storeId),
          eq(discountCodes.batchId, discountCodeBatches.id),
        ),
      )
      .leftJoin(
        discountRedemptions,
        and(
          eq(discountRedemptions.storeId, discountCodes.storeId),
          eq(discountRedemptions.codeId, discountCodes.id),
        ),
      )
      .where(
        and(
          this.ofStore(discountCodeBatches.storeId),
          eq(discountCodeBatches.discountId, discountId),
        ),
      )
      .groupBy(
        discountCodeBatches.id,
        discountCodeBatches.discountId,
        discountCodeBatches.prefix,
        discountCodeBatches.createdAt,
      )
      .orderBy(desc(discountCodeBatches.createdAt), desc(discountCodeBatches.id));
    return rows.map((row) => ({ ...row, id: row.id as Uuid, discountId: row.discountId as Uuid }));
  }

  async batch(discountId: Uuid, id: Uuid): Promise<CodeBatch | null> {
    const [row] = await this.tx
      .select()
      .from(discountCodeBatches)
      .where(
        and(
          this.ofStore(discountCodeBatches.storeId),
          eq(discountCodeBatches.id, id),
          eq(discountCodeBatches.discountId, discountId),
        ),
      );
    return row === undefined
      ? null
      : { id, discountId, prefix: row.prefix, createdAt: row.createdAt };
  }

  async codesOf(batchId: Uuid): Promise<readonly UniqueCode[]> {
    const rows = await this.#select(eq(discountCodes.batchId, batchId)).orderBy(
      asc(discountCodes.id),
    );
    return rows.map(uniqueCodeOf);
  }

  async withdraw(batchId: Uuid): Promise<void> {
    const ofBatch = and(this.ofStore(discountCodes.storeId), eq(discountCodes.batchId, batchId));
    await this.tx.delete(discountCodes).where(
      and(
        ofBatch,
        notExists(
          this.tx
            .select({ id: discountRedemptions.id })
            .from(discountRedemptions)
            .where(
              and(
                eq(discountRedemptions.storeId, discountCodes.storeId),
                eq(discountRedemptions.codeId, discountCodes.id),
              ),
            ),
        ),
      ),
    );
    await this.tx
      .delete(discountCodeBatches)
      .where(
        and(
          this.ofStore(discountCodeBatches.storeId),
          eq(discountCodeBatches.id, batchId),
          notExists(this.tx.select({ id: discountCodes.id }).from(discountCodes).where(ofBatch)),
        ),
      );
  }
}

/** Verified boundary: identifiers are the UUIDs the database holds. */
const uniqueCodeOf = (row: {
  readonly id: string;
  readonly discountId: string;
  readonly code: string;
  readonly usedBy: string | null;
}): UniqueCode => ({
  id: row.id as Uuid,
  discountId: row.discountId as Uuid,
  code: row.code,
  usedBy: row.usedBy as Uuid | null,
});

export function discountCodeRepositoryOf(
  units: Pick<UnitOfWork, 'scope'>,
): () => DiscountCodeRepository {
  return () => new PostgresDiscountCodes(units.scope);
}
