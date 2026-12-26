// The two audit logs of PostgreSQL as one (security §12): `tenant.audit_logs` under row-level
// security, and what `platform.audit_logs` says of the store or, without a store, its organization.
import type { Uuid } from '@sb/core';
import { platformAuditLogs, storeAuditLogs, stores } from '@sb/db';
import { and, desc, eq, gte, isNull, lt, or, type SQL, sql } from 'drizzle-orm';

import { keysetAfter } from '../../../runtime/database/keyset.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type {
  AuditFilter,
  AuditLogReader,
  AuditPosition,
  AuditRecord,
} from '../application/audit-trail.ts';

type Log = typeof platformAuditLogs | typeof storeAuditLogs;

const columnsOf = (log: Log) => ({
  id: log.id,
  occurredAt: log.occurredAt,
  actorType: log.actorType,
  actorId: log.actorId,
  action: log.action,
  resourceId: log.resourceId,
  summary: log.summary,
  ip: log.ip,
  userAgent: log.userAgent,
});

function selected(log: Log, filter: AuditFilter, after: AuditPosition | null): SQL | undefined {
  return and(
    keysetAfter([log.occurredAt, log.id], 'desc', after === null ? null : [after.at, after.id]),
    // The platform's people are not told apart, so nobody can ask for one of them.
    filter.actorId === undefined
      ? undefined
      : and(eq(log.actorType, 'user'), eq(log.actorId, filter.actorId)),
    filter.area === undefined ? undefined : sql`starts_with(${log.action}, ${`${filter.area}.`})`,
    filter.occurredFrom === undefined ? undefined : gte(log.occurredAt, filter.occurredFrom),
    filter.occurredBefore === undefined ? undefined : lt(log.occurredAt, filter.occurredBefore),
  );
}

type Row = Omit<AuditRecord, 'id' | 'actorId' | 'resourceId' | 'summary'> & {
  readonly id: string;
  readonly actorId: string | null;
  readonly resourceId: string | null;
  readonly summary: unknown;
};

const recordOf = (row: Row): AuditRecord => ({
  ...row,
  // Verified boundary: columns that hold UUIDs and JSON objects, written by runtime/audit.
  id: row.id as Uuid,
  actorId: row.actorId as Uuid | null,
  resourceId: row.resourceId as Uuid | null,
  summary: (row.summary ?? {}) as Record<string, unknown>,
});

const newestFirst = (a: AuditRecord, b: AuditRecord): number =>
  b.occurredAt.getTime() - a.occurredAt.getTime() || (a.id < b.id ? 1 : -1);

export class PostgresAuditTrail extends TenantRepository implements AuditLogReader {
  async list(
    filter: AuditFilter,
    after: AuditPosition | null,
    limit: number,
  ): Promise<readonly AuditRecord[]> {
    const own = await this.tx
      .select(columnsOf(storeAuditLogs))
      .from(storeAuditLogs)
      .where(and(this.ofStore(storeAuditLogs.storeId), selected(storeAuditLogs, filter, after)))
      .orderBy(desc(storeAuditLogs.occurredAt), desc(storeAuditLogs.id))
      .limit(limit);
    const organization = this.tx
      .select({ id: stores.organizationId })
      .from(stores)
      .where(eq(stores.id, this.storeId));
    const platform = await this.tx
      .select(columnsOf(platformAuditLogs))
      .from(platformAuditLogs)
      .where(
        and(
          eq(platformAuditLogs.organizationId, sql`(${organization})`),
          or(eq(platformAuditLogs.storeId, this.storeId), isNull(platformAuditLogs.storeId)),
          selected(platformAuditLogs, filter, after),
        ),
      )
      .orderBy(desc(platformAuditLogs.occurredAt), desc(platformAuditLogs.id))
      .limit(limit);
    return [...own, ...platform].map(recordOf).sort(newestFirst).slice(0, limit);
  }
}
