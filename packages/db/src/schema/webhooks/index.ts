// Tables of the webhooks module (data model §9; API-005): where a store's programs want to hear of
// events, and every delivery with the last answer to it. Timestamps have no database default: the
// writer sets them.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';
import { appInstallations } from '../apps/index.ts';
import { bytea } from '../columns.ts';

export const webhooks = tenantTable(
  'webhooks',
  {
    name: text().notNull(),
    url: text().notNull(),
    /** Event types of the topic catalog (`WEBHOOK_TOPICS`). */
    topics: text().array().notNull(),
    /**
     * The app it belongs to (`app_installations`), when it is not the merchant's own: its deliveries
     * are signed with the app's client secret, which is not here.
     */
    appInstallationId: uuid(),
    /** Sealed for this row (`webhookSecretContext`): signing needs the secret itself. */
    secretEncrypted: bytea(),
    secretKeyId: text(),
    /** The secret before the last rotation, while deliveries are signed with it too. */
    previousSecretEncrypted: bytea(),
    previousSecretKeyId: text(),
    previousSecretExpiresAt: timestamp({ withTimezone: true }),
    enabled: boolean().notNull(),
    disabledReason: text(),
    /** The first failure since the last delivery that arrived. */
    failingSince: timestamp({ withTimezone: true }),
    lastDeliveredAt: timestamp({ withTimezone: true }),
    /** A worker is sending to it, until then at the latest: one at a time for each webhook. */
    sendingUntil: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'webhooks_app_installation_fk',
      columns: [table.storeId, table.appInstallationId],
      foreignColumns: [appInstallations.storeId, appInstallations.id],
    }).onDelete('cascade'),
    uniqueIndex('webhooks_store_id_app_installation_id_key')
      .on(table.storeId, table.appInstallationId)
      .where(sql`app_installation_id is not null`),
    check(
      'webhooks_secret_check',
      sql`(secret_encrypted is null) = (secret_key_id is null) and (secret_encrypted is null) = (app_installation_id is not null)`,
    ),
    check('webhooks_topics_check', sql`cardinality(topics) > 0`),
    check(
      'webhooks_disabled_check',
      sql`enabled = (disabled_reason is null) and (disabled_reason is null or disabled_reason in ('switched_off', 'failing'))`,
    ),
    check(
      'webhooks_previous_check',
      sql`(previous_secret_encrypted is null) = (previous_secret_key_id is null) and (previous_secret_encrypted is null) = (previous_secret_expires_at is null)`,
    ),
  ],
);

/** One event for one webhook. A delivery is due at `next_attempt_at`; without one it has ended. */
export const webhookDeliveries = tenantTable(
  'webhook_deliveries',
  {
    webhookId: uuid().notNull(),
    /** The event's identifier, which receivers know repeats by; a test has one of its own. */
    eventId: uuid().notNull(),
    topic: text().notNull(),
    /** The body as it is signed and sent. */
    payload: text().notNull(),
    status: text().notNull(),
    attempts: integer().notNull(),
    responseStatus: integer(),
    failure: text(),
    durationMs: integer(),
    replayOf: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    lastAttemptAt: timestamp({ withTimezone: true }),
    nextAttemptAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'webhook_deliveries_webhook_fk',
      columns: [table.storeId, table.webhookId],
      foreignColumns: [webhooks.storeId, webhooks.id],
    }).onDelete('cascade'),
    index('webhook_deliveries_store_id_webhook_id_created_at_id_idx').on(
      table.storeId,
      table.webhookId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index('webhook_deliveries_store_id_next_attempt_at_idx')
      .on(table.storeId, table.nextAttemptAt)
      .where(sql`status = 'queued'`),
    check(
      'webhook_deliveries_status_check',
      sql`status in ('queued', 'delivered', 'failed', 'cancelled')`,
    ),
    check(
      'webhook_deliveries_next_attempt_check',
      sql`(status = 'queued') = (next_attempt_at is not null)`,
    ),
  ],
);
