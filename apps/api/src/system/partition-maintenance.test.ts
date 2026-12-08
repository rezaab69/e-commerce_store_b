import { Writable } from 'node:stream';

import { manualClock } from '@sb/core';
import type { SystemDatabase } from '@sb/db/system';
import { describe, expect, it } from 'vitest';

import { createLogger } from '../runtime/logging/logger.ts';
import { PartitionMaintenanceProcessor, partitionMaintenanceJob } from './partition-maintenance.ts';

describe('PartitionMaintenanceProcessor (data model §1.5)', () => {
  it('runs daily, and reports the partitions it added to each table', async () => {
    const queries: unknown[] = [];
    const db = {
      execute: (query: unknown) => {
        queries.push(query);
        return Promise.resolve({
          rows: [
            { table: 'platform.audit_logs', created: 1 },
            { table: 'tenant.audit_logs', created: 0 },
          ],
        });
      },
    } as unknown as SystemDatabase;
    const logger = createLogger({
      service: 'worker',
      level: 'silent',
      environment: 'test',
      version: '0',
      destination: new Writable({
        write: (_chunk, _encoding, callback) => {
          callback();
        },
      }),
    });
    const processor = new PartitionMaintenanceProcessor(
      db,
      manualClock('2026-12-08T03:15:00.000Z'),
      logger,
    );

    await expect(processor.process()).resolves.toEqual([
      { table: 'platform.audit_logs', created: 1 },
      { table: 'tenant.audit_logs', created: 0 },
    ]);
    expect(queries).toHaveLength(1);
    expect(partitionMaintenanceJob).toMatchObject({ queue: 'scheduled', schedule: '15 3 * * *' });
  });
});
