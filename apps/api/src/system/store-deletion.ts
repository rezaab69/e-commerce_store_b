// The end of closed stores (P7-WP3; TEN-009, security §9): 30 days after a store closed its files,
// its search documents and its rows are deleted, and ten years later what the law had kept. Every
// step can be repeated, and `deleted_at` is set last, so a run that fails midway goes on the next
// night. No transaction spans two tables: nobody can read the store any more, nor reopen it.
import { Inject, Injectable } from '@nestjs/common';
import type { Clock, Uuid } from '@sb/core';
import type { SystemDatabase } from '@sb/db/system';
import { sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';

import { recordPlatformAudit } from '../runtime/audit/audit-log.ts';
import { asControlTransaction } from '../runtime/database/control-transaction.ts';
import { defineJob } from '../runtime/queue/job.ts';
import type { JobProcessor } from '../runtime/queue/worker-host.ts';
import { CLOCK, LOGGER } from '../runtime/tokens.ts';
import { DELETED_PLATFORM_TABLES, DELETED_TABLES, FINANCIAL_TABLES } from './store-tables.ts';
import { STORE_REMAINS, SYSTEM_DATABASE } from './system.tokens.ts';

const DAY_MS = 24 * 3_600_000;
/** After it a closed store cannot be reopened (`deletionAt` of the tenancy module). */
const REOPEN_DAYS = 30;
const FINANCIAL_YEARS = 10;
/** A night's work; more wait for the next. */
const STORES_PER_RUN = 200;

export const storeDeletionJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.store_deletion',
  payload: z.object({}),
  schedule: '35 2 * * *',
});

/** What a store has outside the database. */
export interface StoreRemains {
  /** Every file under the store's prefix in the object storage. */
  deleteFiles(storeId: Uuid): Promise<void>;
  deleteSearchDocuments(storeId: Uuid): Promise<void>;
}

@Injectable()
export class StoreDeletionProcessor implements JobProcessor<typeof storeDeletionJob> {
  readonly job = storeDeletionJob;
  readonly #db: SystemDatabase;
  readonly #remains: StoreRemains;
  readonly #clock: Clock;
  readonly #logger: Logger;

  constructor(
    @Inject(SYSTEM_DATABASE) db: SystemDatabase,
    @Inject(STORE_REMAINS) remains: StoreRemains,
    @Inject(CLOCK) clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#db = db;
    this.#remains = remains;
    this.#clock = clock;
    this.#logger = logger;
  }

  async process(): Promise<{ readonly deleted: number; readonly purged: number }> {
    const now = this.#clock.now();
    const closed = await this.#stores(sql`
      status = 'closed' AND deleted_at IS NULL
      AND closed_at <= ${new Date(now.getTime() - REOPEN_DAYS * DAY_MS).toISOString()}::timestamptz`);
    const kept = await this.#stores(sql`
      deleted_at <= ${now.toISOString()}::timestamptz - make_interval(years => ${FINANCIAL_YEARS})
      AND (EXISTS (SELECT 1 FROM tenant.orders o WHERE o.store_id = s.id)
        OR EXISTS (SELECT 1 FROM tenant.payment_provider_configs c WHERE c.store_id = s.id))`);
    const deleted = await this.#each(closed, (storeId) => this.#delete(storeId, now));
    const purged = await this.#each(kept, (storeId) =>
      this.#deleteRows('tenant', FINANCIAL_TABLES, storeId),
    );
    return { deleted, purged };
  }

  async #stores(condition: ReturnType<typeof sql>): Promise<readonly Uuid[]> {
    const { rows } = await this.#db.execute<{ id: string }>(
      sql`SELECT s.id FROM platform.stores s WHERE ${condition} ORDER BY s.closed_at LIMIT ${STORES_PER_RUN}`,
    );
    // Verified boundary: the column is a UUID.
    return rows.map(({ id }) => id as Uuid);
  }

  /** One store that fails does not keep the others; the job fails after all of them. */
  async #each(stores: readonly Uuid[], work: (storeId: Uuid) => Promise<void>): Promise<number> {
    const failures: unknown[] = [];
    for (const storeId of stores) {
      try {
        await work(storeId);
        this.#logger.info({ event: 'store.data_deleted', storeId }, 'A closed store was deleted');
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, `${String(failures.length)} store(s) were not deleted`);
    }
    return stores.length;
  }

  async #delete(storeId: Uuid, now: Date): Promise<void> {
    await this.#remains.deleteFiles(storeId);
    await this.#remains.deleteSearchDocuments(storeId);
    await this.#db.execute(sql`
      UPDATE tenant.orders
         SET customer_id = NULL, note = '', attributes = '{}'::jsonb, attribution = NULL
       WHERE store_id = ${storeId}`);
    await this.#db.execute(sql`
      UPDATE tenant.payment_provider_configs
         SET is_enabled = false, credentials_encrypted = NULL, credentials_key_id = NULL,
             credentials_hint = NULL
       WHERE store_id = ${storeId}`);
    await this.#deleteRows('tenant', DELETED_TABLES, storeId);
    await this.#deleteRows('platform', DELETED_PLATFORM_TABLES, storeId);
    await this.#db.transaction(async (raw) => {
      const transaction = asControlTransaction(raw);
      const { rows } = await transaction.execute<{ organization_id: string }>(sql`
        UPDATE platform.stores SET deleted_at = ${now.toISOString()}::timestamptz
         WHERE id = ${storeId} RETURNING organization_id`);
      await recordPlatformAudit(transaction, {
        action: 'store.data_deleted',
        actor: { type: 'system', id: null },
        resourceType: 'store',
        resourceId: storeId,
        summary: { kept: 'orders and payments' },
        occurredAt: now,
        organizationId: (rows[0]?.organization_id ?? null) as Uuid | null,
        storeId,
      });
    });
  }

  async #deleteRows(
    schema: 'tenant' | 'platform',
    tables: readonly string[],
    storeId: Uuid,
  ): Promise<void> {
    for (const table of tables) {
      await this.#db.execute(
        sql`DELETE FROM ${sql.identifier(schema)}.${sql.identifier(table)} WHERE store_id = ${storeId}`,
      );
    }
  }
}
