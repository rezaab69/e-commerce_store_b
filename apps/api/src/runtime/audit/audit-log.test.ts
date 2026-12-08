import { createUuidV7Generator, manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { runWithCorrelation } from '../correlation.ts';
import type { ControlTransaction } from '../database/control-transaction.ts';
import { recordPlatformAudit } from './audit-log.ts';
import { runWithOrigin } from './request-origin.ts';

const ids = createUuidV7Generator();
const occurredAt = manualClock('2026-12-08T10:00:00.000Z').now();

function capturing(): { readonly rows: unknown[]; readonly transaction: ControlTransaction } {
  const rows: unknown[] = [];
  const transaction = {
    insert: () => ({
      values: (row: unknown) => {
        rows.push(row);
        return Promise.resolve();
      },
    }),
  } as unknown as ControlTransaction;
  return { rows, transaction };
}

describe('recordPlatformAudit (security §12)', () => {
  const userId = ids.next();
  const organizationId = ids.next();
  const entry = {
    action: 'organization.updated',
    actor: { type: 'user', id: userId },
    resourceType: 'organization',
    resourceId: organizationId,
    summary: { fields: ['name'] },
    organizationId,
    storeId: null,
    occurredAt,
  } as const;

  it('adds the request’s address, user agent and identifier', async () => {
    const { rows, transaction } = capturing();

    await runWithCorrelation({ requestId: 'req_1' }, () =>
      runWithOrigin({ ip: '192.0.2.10', userAgent: `Browser/${'x'.repeat(600)}` }, () =>
        recordPlatformAudit(transaction, entry),
      ),
    );

    expect(rows).toEqual([
      {
        occurredAt,
        actorType: 'user',
        actorId: userId,
        action: 'organization.updated',
        resourceType: 'organization',
        resourceId: organizationId,
        summary: { fields: ['name'] },
        ip: '192.0.2.10',
        userAgent: `Browser/${'x'.repeat(504)}`,
        requestId: 'req_1',
        organizationId,
        storeId: null,
      },
    ]);
  });

  it('leaves the origin empty outside a request, as in a job', async () => {
    const { rows, transaction } = capturing();

    await recordPlatformAudit(transaction, { ...entry, summary: undefined as never });

    expect(rows).toEqual([
      expect.objectContaining({ ip: null, userAgent: null, requestId: null, summary: {} }),
    ]);
  });
});
