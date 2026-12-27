// Partition maintenance (data model §1.5): every day the worker makes sure each range-partitioned
// table of the platform and tenant schemas has its partitions for this month and the next twelve.
// It runs as `sb_system` through `platform.create_monthly_partitions`, the only way that role can
// add partitions; the function gives a tenant partition forced row-level security and the store
// policy, and the runtime role no privilege on any partition. Dropping old partitions is the
// retention job's (`retention.ts`).
import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@sb/core';
import type { SystemDatabase } from '@sb/db/system';
import { sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';

import { defineJob } from '../runtime/queue/job.ts';
import type { JobProcessor } from '../runtime/queue/worker-host.ts';
import { CLOCK, LOGGER } from '../runtime/tokens.ts';
import { SYSTEM_DATABASE } from './system.tokens.ts';

/** This month and the twelve after it. */
const MONTHS_AHEAD = 13;

export const partitionMaintenanceJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.partitions',
  payload: z.object({}),
  schedule: '15 3 * * *',
});

export interface PartitionReport {
  readonly table: string;
  readonly created: number;
}

@Injectable()
export class PartitionMaintenanceProcessor implements JobProcessor<typeof partitionMaintenanceJob> {
  readonly job = partitionMaintenanceJob;
  readonly #db: SystemDatabase;
  readonly #clock: Clock;
  readonly #logger: Logger;

  constructor(
    @Inject(SYSTEM_DATABASE) db: SystemDatabase,
    @Inject(CLOCK) clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#db = db;
    this.#clock = clock;
    this.#logger = logger;
  }

  async process(): Promise<readonly PartitionReport[]> {
    const today = this.#clock.now().toISOString().slice(0, 10);
    const result = await this.#db.execute<{ table: string; created: number }>(sql`
      SELECT c.oid::regclass::text AS table,
             platform.create_monthly_partitions(c.oid, ${today}::date, ${MONTHS_AHEAD}) AS created
        FROM pg_partitioned_table p
        JOIN pg_class c ON c.oid = p.partrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname IN ('platform', 'tenant') AND p.partstrat = 'r' AND NOT c.relispartition
       ORDER BY 1`);
    const reports = result.rows.map(({ table, created }) => ({ table, created }));
    this.#logger.info(
      { event: 'partitions.maintained', tables: reports },
      'Partitions are in place a year ahead',
    );
    return reports;
  }
}
