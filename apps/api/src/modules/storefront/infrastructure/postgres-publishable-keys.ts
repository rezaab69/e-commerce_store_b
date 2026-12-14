// `platform.publishable_keys` (data model §3). It is a control-plane table, without row-level
// security, so every statement names the store. Staff change keys in the store's unit of work; a
// request that presents a key looks it up before any store is known.
import { invariant, type Uuid } from '@sb/core';
import { publishableKeys, type RuntimeDatabase } from '@sb/db';
import { and, asc, eq, sql } from 'drizzle-orm';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { PublishableKeyRecord, PublishableKeyRepository } from '../application/ports.ts';

function recordOf(row: typeof publishableKeys.$inferSelect): PublishableKeyRecord {
  // Verified boundary: identifiers are the UUIDs the database holds.
  return { ...row, id: row.id as Uuid, storeId: row.storeId as Uuid };
}

export class PostgresPublishableKeys implements PublishableKeyRepository {
  readonly #units: Pick<UnitOfWork, 'controlTransaction'>;

  constructor(units: Pick<UnitOfWork, 'controlTransaction'>) {
    this.#units = units;
  }

  #tx(): ControlTransaction {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Publishable keys change in a unit of work');
    return transaction;
  }

  async lock(storeId: Uuid): Promise<void> {
    await this.#tx().execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`publishable-keys:${storeId}`}, 0))`,
    );
  }

  async list(storeId: Uuid): Promise<readonly PublishableKeyRecord[]> {
    const rows = await this.#tx()
      .select()
      .from(publishableKeys)
      .where(eq(publishableKeys.storeId, storeId))
      .orderBy(asc(publishableKeys.createdAt), asc(publishableKeys.id));
    return rows.map(recordOf);
  }

  async insert(key: PublishableKeyRecord): Promise<void> {
    await this.#tx()
      .insert(publishableKeys)
      .values({ ...key, allowedOrigins: [...key.allowedOrigins] });
  }

  async delete(storeId: Uuid, id: Uuid): Promise<PublishableKeyRecord | null> {
    const [row] = await this.#tx()
      .delete(publishableKeys)
      .where(and(eq(publishableKeys.storeId, storeId), eq(publishableKeys.id, id)))
      .returning();
    return row === undefined ? null : recordOf(row);
  }
}

/** The key a request presents, read from the database. */
export async function findPublishableKey(
  db: RuntimeDatabase,
  key: string,
): Promise<PublishableKeyRecord | null> {
  const [row] = await db.select().from(publishableKeys).where(eq(publishableKeys.key, key));
  return row === undefined ? null : recordOf(row);
}
