import { createUuidV7Generator, manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { createTenantScope, type TenantScope } from '../database/tenant-repository.ts';
import type { UnitOfWork } from '../database/unit-of-work.ts';
import { StoreAuditTrail } from './store-audit-trail.ts';

describe('StoreAuditTrail', () => {
  it('writes the entry in the open unit of work, as a row of its store', async () => {
    const ids = createUuidV7Generator();
    const storeId = ids.next();
    const rows: unknown[] = [];
    const transaction = {
      insert: () => ({
        values: (row: unknown) => {
          rows.push(row);
          return Promise.resolve();
        },
      }),
    };
    const scope: TenantScope = createTenantScope(
      { storeId, actor: { kind: 'job', job: 'test.job', jobId: '1' } },
      transaction as never,
    );
    const trail = new StoreAuditTrail({ scope } as unknown as UnitOfWork);
    const occurredAt = manualClock('2026-12-08T10:00:00.000Z').now();

    await trail.record({
      action: 'store.updated',
      actor: { type: 'system', id: null },
      resourceType: 'store',
      resourceId: storeId,
      occurredAt,
    });

    expect(rows).toEqual([
      expect.objectContaining({
        storeId,
        action: 'store.updated',
        actorType: 'system',
        occurredAt,
      }),
    ]);
  });
});
