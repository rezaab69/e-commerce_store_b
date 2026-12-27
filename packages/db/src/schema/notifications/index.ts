// Tables of the notifications module (data model §7; commerce flows §13; NTF-001): the log of every
// email a store sent, which also keeps an email from being sent twice, and what each member of staff
// chose to be told about. The log is not partitioned: PostgreSQL would then keep the deduplication
// key unique within a month only (data model §1.5); rows are deleted after 90 days (security §9).
// Timestamps have no database default: the writer sets them from its injected clock.
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';
import { bytea, citext } from '../columns.ts';

export const NOTIFICATION_TYPES = [
  'order_confirmation',
  'shipping_confirmation',
  'shipping_update',
  'order_cancelled',
  'order_refunded',
  'sign_in_code',
  'staff_new_order',
  'staff_contact_message',
  'abandoned_checkout',
  'order_invoice',
  'ready_for_pickup',
  'staff_capture_reminder',
  'staff_low_stock',
  'review_request',
] as const;

export const EMAIL_STATUSES = [
  'queued',
  'sending',
  'sent',
  'failed',
  'bounced',
  'complained',
] as const;

/** One email to one recipient. Its text is not kept: a sign-in code must not be. */
export const emailMessages = tenantTable(
  'email_messages',
  {
    type: text({ enum: NOTIFICATION_TYPES }).notNull(),
    /** Sent by staff to themselves, to see what it looks like. */
    isTest: boolean().notNull(),
    toEmail: citext().notNull(),
    /** Null until it was written, when it is sent. */
    subject: text(),
    status: text({ enum: EMAIL_STATUSES }).notNull(),
    attempts: integer().notNull(),
    /** Until when the worker that is sending it is left alone. */
    leasedUntil: timestamp({ withTimezone: true }),
    provider: text(),
    /** The `Message-ID` it was sent with. */
    providerMessageId: text(),
    /** What the mail server said, when it was refused or came back. */
    error: text(),
    relatedType: text({ enum: ['order', 'sign_in_code', 'form_submission', 'cart', 'low_stock'] }),
    relatedId: uuid(),
    /** The shipment or the refund of the order it is about. */
    detailId: uuid(),
    /** The event and the recipient: what may be sent once. */
    dedupeKey: text().notNull(),
    /** The language of a test; other emails are in their recipient's. */
    locale: text(),
    sentAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('email_messages_store_id_dedupe_key_key').on(table.storeId, table.dedupeKey),
    index('email_messages_store_id_created_at_idx').on(table.storeId, table.createdAt, table.id),
    check(
      'email_messages_type_check',
      sql`type in ('order_confirmation', 'shipping_confirmation', 'shipping_update', 'order_cancelled', 'order_refunded', 'sign_in_code', 'staff_new_order', 'staff_contact_message', 'abandoned_checkout', 'order_invoice', 'ready_for_pickup', 'staff_capture_reminder', 'staff_low_stock', 'review_request')`,
    ),
    check(
      'email_messages_status_check',
      sql`status in ('queued', 'sending', 'sent', 'failed', 'bounced', 'complained')`,
    ),
    check('email_messages_lease_check', sql`(status = 'sending') = (leased_until is not null)`),
    check(
      'email_messages_related_check',
      sql`(related_type is null) = (related_id is null) and (detail_id is null or related_type = 'order')`,
    ),
  ],
);

export const SENDER_STATUSES = ['pending', 'verified', 'failed'] as const;
export const SENDER_PROBLEMS = ['missing', 'mismatch', 'dns_unavailable'] as const;

/** The merchant's own address that emails to shoppers come from (NTF-003), one per store. */
export const senderDomains = tenantTable(
  'sender_domains',
  {
    address: text().notNull(),
    /** What the address ends with; where the DNS record is. */
    domain: text().notNull(),
    selector: text().notNull(),
    publicKey: text().notNull(),
    /** Sealed with a data key of its own (security §8). */
    privateKeyEncrypted: bytea().notNull(),
    privateKeyId: text().notNull(),
    status: text({ enum: SENDER_STATUSES }).notNull(),
    problem: text({ enum: SENDER_PROBLEMS }),
    hasDmarc: boolean(),
    failingSince: timestamp({ withTimezone: true }),
    verifiedAt: timestamp({ withTimezone: true }),
    requestedAt: timestamp({ withTimezone: true }).notNull(),
    lastCheckedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('sender_domains_store_id_key').on(table.storeId),
    check('sender_domains_status_check', sql`status in ('pending', 'verified', 'failed')`),
    check(
      'sender_domains_problem_check',
      sql`problem in ('missing', 'mismatch', 'dns_unavailable')`,
    ),
    check('sender_domains_verified_check', sql`status <> 'verified' or verified_at is not null`),
  ],
);

/** A store's own words for an email in one language (NTF-002); defaults live in code. */
export const notificationTemplates = tenantTable(
  'notification_templates',
  {
    type: text({ enum: NOTIFICATION_TYPES }).notNull(),
    /** BCP 47, in its canonical form. */
    locale: text().notNull(),
    subject: text().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('notification_templates_store_id_type_locale_key').on(
      table.storeId,
      table.type,
      table.locale,
    ),
    // One line: what a subject must be, whatever wrote it (security §6.1).
    check('notification_templates_subject_check', sql`subject !~ '[[:cntrl:]]'`),
  ],
);

/** What a member of staff chose; without a row the default of their role holds. */
export const notificationPreferences = tenantTable(
  'notification_preferences',
  {
    userId: uuid().notNull(),
    newOrder: boolean().notNull(),
    /** `null` while they have not chosen: the default of their role holds. */
    lowStock: boolean(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('notification_preferences_store_id_user_id_key').on(table.storeId, table.userId),
  ],
);
