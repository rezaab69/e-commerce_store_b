import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { type AuditRecord, AuditTrail } from './audit-trail.ts';

const ada = '019ab000-0000-7000-8000-000000000001' as Uuid;
const sync = '019ab000-0000-7000-8000-000000000003' as Uuid;
const gone = '019ab000-0000-7000-8000-000000000002' as Uuid;

const entry = (change: Partial<AuditRecord>): AuditRecord => ({
  id: '019ab000-0000-7000-8000-0000000000aa' as Uuid,
  occurredAt: new Date('2026-12-26T10:00:00.000Z'),
  actorType: 'user',
  actorId: ada,
  action: 'product.updated',
  resourceId: null,
  summary: { fields: ['title'] },
  ip: '203.0.113.7',
  userAgent: 'Firefox',
  ...change,
});

async function read(entries: readonly AuditRecord[]) {
  const asked: (readonly Uuid[])[] = [];
  const trail = new AuditTrail(
    () => ({ list: () => Promise.resolve(entries) }),
    (ids) => {
      asked.push(ids);
      return Promise.resolve(new Map([[ada, { name: 'Ada', email: 'ada@example.com' }]]));
    },
    (ids) => Promise.resolve(new Map(ids.includes(sync) ? [[sync, 'Stock sync']] : [])),
  );
  return { asked, page: await trail.page({}, null, 50) };
}

describe('AuditTrail (P7.5.5)', () => {
  it('names the people, once each, and leaves out who is gone', async () => {
    const { asked, page } = await read([entry({}), entry({}), entry({ actorId: gone })]);

    expect(asked).toEqual([[ada, gone]]);
    expect(page.map(({ person }) => person?.name ?? null)).toEqual(['Ada', 'Ada', null]);
  });

  it('names API tokens, which are no people', async () => {
    const { asked, page } = await read([
      entry({ actorType: 'app', actorId: sync }),
      entry({ actorType: 'app', actorId: gone }),
    ]);

    expect(asked).toEqual([[]]);
    expect(page.map(({ person }) => person)).toEqual([{ name: 'Stock sync', email: null }, null]);
  });

  it('shows what the platform did, not who of its people, nor their notes', async () => {
    const { page } = await read([
      entry({
        actorType: 'staff',
        action: 'store.status_changed',
        summary: { from: 'active', to: 'suspended', reason: 'report 12', operator: 'eve' },
      }),
    ]);

    expect(page[0]).toMatchObject({
      actorType: 'staff',
      actorId: null,
      ip: null,
      userAgent: null,
      summary: { from: 'active', to: 'suspended' },
    });
    expect(JSON.stringify(page)).not.toContain('eve');
    expect(JSON.stringify(page)).not.toContain('report 12');
  });
});
