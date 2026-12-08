// The audit logs (security §12; data model §3, §7): who did what to which resource, from where.
// The store's trail is a tenant table; organization-, account- and platform-level entries are in
// the control plane. Both are append-only: the runtime role may insert and read, never update or
// delete. Both are partitioned by month and dropped by partition (security §9).
import { sql } from 'drizzle-orm';
import { check, index, inet, jsonb, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { partitionedTenantTable } from '../../tenant-table.ts';
import { platformSchema } from '../schemas.ts';

/** Who acted: a merchant or staff user, platform staff, an app, the platform, or nobody signed in. */
export const AUDIT_ACTOR_TYPES = ['user', 'staff', 'app', 'system', 'anonymous'] as const;

const actorCheck = (name: string) =>
  check(
    `${name}_actor_type_check`,
    sql.raw(`actor_type in (${AUDIT_ACTOR_TYPES.map((type) => `'${type}'`).join(', ')})`),
  );

function entryColumns() {
  return {
    actorType: text({ enum: AUDIT_ACTOR_TYPES }).notNull(),
    actorId: uuid(),
    /** `<resource>.<past-tense verb>`, such as `member.removed`. */
    action: text().notNull(),
    resourceType: text().notNull(),
    resourceId: uuid(),
    /** What changed, without secrets. */
    summary: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    ip: inet(),
    userAgent: text(),
    requestId: text(),
  };
}

/** The store's audit trail (IDN-007, IDN-008). */
export const storeAuditLogs = partitionedTenantTable('audit_logs', entryColumns(), (table) => [
  index('audit_logs_store_id_occurred_at_idx').on(table.storeId, table.occurredAt.desc(), table.id),
  actorCheck('audit_logs'),
]);

/** Organization-, account- and platform-level entries; `store_id` when one store is concerned. */
export const platformAuditLogs = platformSchema.table(
  'audit_logs',
  {
    id: uuid()
      .notNull()
      .default(sql`uuidv7()`),
    occurredAt: timestamp({ withTimezone: true }).notNull(),
    organizationId: uuid(),
    storeId: uuid(),
    ...entryColumns(),
  },
  (table) => [
    primaryKey({ name: 'audit_logs_pkey', columns: [table.id, table.occurredAt] }),
    index('audit_logs_organization_id_occurred_at_idx').on(
      table.organizationId,
      table.occurredAt.desc(),
      table.id,
    ),
    index('audit_logs_actor_id_occurred_at_idx').on(table.actorId, table.occurredAt.desc()),
    actorCheck('audit_logs'),
  ],
);
