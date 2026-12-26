import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { AuditView } from '../../../audit/index.ts';
import { AUDIT_COLUMNS, auditRecord } from './audit-csv.ts';

const entry: AuditView = {
  id: '01938c1a-7b00-7000-8000-000000000001' as Uuid,
  occurredAt: new Date('2026-12-26T10:00:00.000Z'),
  actorType: 'user',
  actorId: null,
  person: null,
  action: 'store.updated',
  resourceId: null,
  summary: {},
  ip: null,
  userAgent: null,
};

describe('an exported entry of the audit log (IDN-008)', () => {
  it('has a cell for each column, empty for what is not known', () => {
    const record = auditRecord(entry);
    expect(record).toHaveLength(AUDIT_COLUMNS.length);
    expect(record.filter((cell) => cell !== '')).toEqual([
      '2026-12-26T10:00:00.000Z',
      'user',
      'store.updated',
    ]);
  });

  it('is no formula, whatever the browser called itself', () => {
    const record = auditRecord({
      ...entry,
      summary: { fields: ['name'] },
      ip: '203.0.113.7',
      userAgent: '=HYPERLINK("https://evil.example")',
    });
    expect(record.at(-1)).toBe(`'=HYPERLINK("https://evil.example")`);
    expect(record).toContain('{"fields":["name"]}');
  });
});
