// Infrastructure tables of the control plane (data model §3): the transactional outbox, the record
// of processed events, and stored idempotent responses. Timestamps have no database default: the
// writer sets them from its injected clock (engineering standards §3).
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { platformSchema } from '../schemas.ts';

/**
 * Domain events, written in the transaction that caused them (system architecture §10.1).
 * Partitioned by month on `occurred_at` (data model §1.5), so the key includes it.
 */
export const outboxEvents = platformSchema.table(
  'outbox_events',
  {
    id: uuid()
      .notNull()
      .default(sql`uuidv7()`),
    storeId: uuid(),
    aggregateType: text().notNull(),
    aggregateId: uuid().notNull(),
    type: text().notNull(),
    version: integer().notNull(),
    payload: jsonb().notNull(),
    occurredAt: timestamp({ withTimezone: true }).notNull(),
    publishedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.id, table.occurredAt] }),
    index('outbox_events_unpublished_idx')
      .on(table.occurredAt, table.id)
      .where(sql`published_at is null`),
  ],
);

/** The events each consumer has handled: a repeat is ignored (system architecture §10.1). */
export const processedEvents = platformSchema.table(
  'processed_events',
  {
    consumer: text().notNull(),
    eventId: uuid().notNull(),
    processedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.consumer, table.eventId] })],
);

export const IDEMPOTENCY_STATUSES = ['in_progress', 'completed'] as const;

/** The first response to an `Idempotency-Key`, replayed for 24 hours (API design §6.2). */
export const idempotencyKeys = platformSchema.table(
  'idempotency_keys',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    scope: text().notNull(),
    key: text().notNull(),
    requestHash: text().notNull(),
    status: text({ enum: IDEMPOTENCY_STATUSES }).notNull(),
    responseStatus: integer(),
    responseBody: jsonb(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('idempotency_keys_scope_key_key').on(table.scope, table.key),
    index('idempotency_keys_expires_at_idx').on(table.expiresAt),
    check('idempotency_keys_status_check', sql`status in ('in_progress', 'completed')`),
  ],
);
