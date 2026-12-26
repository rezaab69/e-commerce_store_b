// The columns of an audit log export (P7.5.5).
import type { AuditView } from '../../../audit/index.ts';

export const AUDIT_COLUMNS = [
  'Time',
  'Actor type',
  'Actor name',
  'Actor email',
  'Action',
  'Resource ID',
  'Details',
  'IP address',
  'Browser',
];

export function auditRecord(entry: AuditView): readonly string[] {
  return [
    entry.occurredAt.toISOString(),
    entry.actorType,
    entry.person?.name ?? '',
    entry.person?.email ?? '',
    entry.action,
    entry.resourceId ?? '',
    Object.keys(entry.summary).length === 0 ? '' : JSON.stringify(entry.summary),
    entry.ip ?? '',
    entry.userAgent ?? '',
  ];
}
