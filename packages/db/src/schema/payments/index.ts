// Tables of the payments module (data model §6; commerce flows §5): the payment methods a store has
// set up, the attempts to pay for a cart, the ledger of what moved at the provider, and the raw
// notifications of providers. No table holds card data: a payment is a provider's reference, an
// amount and a status (security §8). Timestamps have no database default: the writer sets them
// from its clock.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { bytea } from '../columns.ts';
import { tenantTable } from '../../tenant-table.ts';
import { orders } from '../orders/index.ts';

export const PAYMENT_MODES = ['test', 'live'] as const;
export const PAYMENT_SESSION_STATUSES = [
  'pending',
  'requires_action',
  'authorized',
  'captured',
  'failed',
  'canceled',
  'expired',
] as const;
export const TRANSACTION_KINDS = ['authorization', 'capture', 'sale', 'refund', 'void'] as const;
export const TRANSACTION_STATUSES = ['pending', 'success', 'failure'] as const;
export const PAYMENT_NOTIFICATION_STATUSES = [
  'received',
  'verified',
  'processed',
  'ignored',
  'rejected',
  'duplicate',
] as const;

export const PAYMENT_RISK_LEVELS = ['normal', 'elevated', 'high'] as const;
export const DISPUTE_REASONS = [
  'fraudulent',
  'not_received',
  'not_as_described',
  'duplicate',
  'other',
] as const;
export const DISPUTE_STATUSES = ['needs_response', 'under_review', 'won', 'lost'] as const;

export interface PaymentProviderSettings {
  /** What the shopper is told to do, for a manual method. */
  readonly instructions?: string;
}

/** One payment method of a store. A gateway's test and live accounts are two rows. */
export const paymentProviderConfigs = tenantTable(
  'payment_provider_configs',
  {
    provider: text().notNull(),
    /** `live` for a manual method, which has no sandbox. */
    mode: text({ enum: PAYMENT_MODES }).notNull(),
    /** What shoppers read. */
    displayName: text().notNull(),
    isEnabled: boolean().notNull(),
    position: integer().notNull(),
    /** The sealed credentials with their own wrapped data key; null for a manual method. */
    credentialsEncrypted: bytea(),
    /** The key-management key that wraps the data key. */
    credentialsKeyId: text(),
    /** The end of the credential, all that is ever shown of it again. */
    credentialsHint: text(),
    settings: jsonb().$type<PaymentProviderSettings>().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('payment_provider_configs_store_id_provider_mode_key').on(
      table.storeId,
      table.provider,
      table.mode,
    ),
    // Shoppers see a provider once: its test account or its live one.
    uniqueIndex('payment_provider_configs_one_enabled_idx')
      .on(table.storeId, table.provider)
      .where(sql`is_enabled`),
    check('payment_provider_configs_mode_check', sql`mode IN ('test', 'live')`),
    check(
      'payment_provider_configs_credentials_check',
      sql`(credentials_encrypted IS NULL) = (credentials_key_id IS NULL)`,
    ),
  ],
);

/** One attempt to pay for a cart with a provider. */
export const paymentSessions = tenantTable(
  'payment_sessions',
  {
    /** Without a foreign key: the payment outlives an old cart. */
    cartId: uuid().notNull(),
    providerConfigId: uuid().notNull(),
    provider: text().notNull(),
    /** Copied from the method: a test payment stays one. */
    mode: text({ enum: PAYMENT_MODES }).notNull(),
    /** The provider's identifier of the payment; null until the provider has answered. */
    providerRef: text(),
    status: text({ enum: PAYMENT_SESSION_STATUSES }).notNull(),
    amount: bigint({ mode: 'number' }).notNull(),
    currencyCode: text().notNull(),
    /** One per attempt: the same key never makes a second payment. */
    idempotencyKey: text().notNull(),
    /** Where the shopper pays, for a provider with a page of its own. */
    redirectUrl: text(),
    /** Why it failed, as the provider's code. */
    errorCode: text(),
    /** What the provider thinks of the payment; null when it says nothing (PAY-010). */
    riskLevel: text({ enum: PAYMENT_RISK_LEVELS }),
    riskReasons: text()
      .array()
      .notNull()
      .default(sql`'{}'`),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    /** Whoever talks to the provider about this payment holds it until then; null when nobody does. */
    leasedUntil: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'payment_sessions_provider_config_fk',
      columns: [table.storeId, table.providerConfigId],
      foreignColumns: [paymentProviderConfigs.storeId, paymentProviderConfigs.id],
    }),
    unique('payment_sessions_store_id_provider_provider_ref_key').on(
      table.storeId,
      table.provider,
      table.providerRef,
    ),
    unique('payment_sessions_store_id_idempotency_key_key').on(table.storeId, table.idempotencyKey),
    index('payment_sessions_store_id_cart_id_idx').on(table.storeId, table.cartId),
    index('payment_sessions_store_id_provider_config_id_idx').on(
      table.storeId,
      table.providerConfigId,
    ),
    // The nightly sweep of attempts nobody finished.
    index('payment_sessions_store_id_expires_at_idx')
      .on(table.storeId, table.expiresAt)
      .where(sql`status IN ('pending', 'requires_action', 'authorized')`),
    check('payment_sessions_mode_check', sql`mode IN ('test', 'live')`),
    check(
      'payment_sessions_status_check',
      sql`status IN ('pending', 'requires_action', 'authorized', 'captured', 'failed', 'canceled', 'expired')`,
    ),
    check('payment_sessions_amount_check', sql`amount > 0`),
    check('payment_sessions_risk_level_check', sql`risk_level IN ('normal', 'elevated', 'high')`),
    check(
      'payment_sessions_provider_ref_check',
      sql`provider_ref IS NOT NULL OR status NOT IN ('requires_action', 'authorized', 'captured')`,
    ),
  ],
);

/** What moved, or failed to, at a provider. Append-only, but for the order it comes to belong to. */
export const transactions = tenantTable(
  'transactions',
  {
    /** The order the payment became; null until there is one. */
    orderId: uuid(),
    paymentSessionId: uuid(),
    kind: text({ enum: TRANSACTION_KINDS }).notNull(),
    status: text({ enum: TRANSACTION_STATUSES }).notNull(),
    amount: bigint({ mode: 'number' }).notNull(),
    currencyCode: text().notNull(),
    provider: text().notNull(),
    providerRef: text().notNull(),
    /** The transaction this one captures, voids or refunds. */
    parentId: uuid(),
    errorCode: text(),
    processedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'transactions_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    foreignKey({
      name: 'transactions_payment_session_fk',
      columns: [table.storeId, table.paymentSessionId],
      foreignColumns: [paymentSessions.storeId, paymentSessions.id],
    }),
    foreignKey({
      name: 'transactions_parent_fk',
      columns: [table.storeId, table.parentId],
      foreignColumns: [table.storeId, table.id],
    }),
    unique('transactions_store_id_provider_provider_ref_kind_key').on(
      table.storeId,
      table.provider,
      table.providerRef,
      table.kind,
    ),
    index('transactions_store_id_payment_session_id_idx').on(table.storeId, table.paymentSessionId),
    index('transactions_store_id_order_id_idx').on(table.storeId, table.orderId),
    // Few at any time: money no order has claimed, which the reconciliation looks at (P4.12.3).
    index('transactions_store_id_processed_at_unclaimed_idx')
      .on(table.storeId, table.processedAt)
      .where(sql`order_id IS NULL AND status = 'success'`),
    index('transactions_store_id_parent_id_idx').on(table.storeId, table.parentId),
    check(
      'transactions_kind_check',
      sql`kind IN ('authorization', 'capture', 'sale', 'refund', 'void')`,
    ),
    check('transactions_status_check', sql`status IN ('pending', 'success', 'failure')`),
    check('transactions_amount_check', sql`amount > 0`),
  ],
);

/**
 * A shopper asked their bank for the money back (PAY-010): as the provider reports it, with its
 * reference, or as staff recorded it. No money moves by a row here.
 */
export const paymentDisputes = tenantTable(
  'payment_disputes',
  {
    /** Of one staff recorded; one a provider reports is of its payment, whose order the ledger knows. */
    orderId: uuid(),
    paymentSessionId: uuid(),
    provider: text().notNull(),
    /** The provider's identifier of the dispute. */
    providerRef: text(),
    status: text({ enum: DISPUTE_STATUSES }).notNull(),
    reason: text({ enum: DISPUTE_REASONS }).notNull(),
    amount: bigint({ mode: 'number' }).notNull(),
    currencyCode: text().notNull(),
    respondBy: timestamp({ withTimezone: true }),
    openedAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
    closedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'payment_disputes_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    foreignKey({
      name: 'payment_disputes_payment_session_fk',
      columns: [table.storeId, table.paymentSessionId],
      foreignColumns: [paymentSessions.storeId, paymentSessions.id],
    }),
    unique('payment_disputes_store_id_provider_provider_ref_key').on(
      table.storeId,
      table.provider,
      table.providerRef,
    ),
    index('payment_disputes_store_id_order_id_idx').on(table.storeId, table.orderId),
    index('payment_disputes_store_id_payment_session_id_idx').on(
      table.storeId,
      table.paymentSessionId,
    ),
    check('payment_disputes_amount_check', sql`amount > 0`),
    check(
      'payment_disputes_status_check',
      sql`status IN ('needs_response', 'under_review', 'won', 'lost')`,
    ),
    check(
      'payment_disputes_reason_check',
      sql`reason IN ('fraudulent', 'not_received', 'not_as_described', 'duplicate', 'other')`,
    ),
    check(
      'payment_disputes_closed_check',
      sql`(closed_at IS NOT NULL) = (status IN ('won', 'lost'))`,
    ),
    // By staff of an order, or by a provider of a payment.
    check(
      'payment_disputes_source_check',
      sql`(order_id IS NULL) <> (payment_session_id IS NULL) AND (payment_session_id IS NULL) = (provider_ref IS NULL)`,
    ),
  ],
);

/** A provider's notification as it arrived (commerce flows §5.3), kept for 90 days. */
export const paymentNotifications = tenantTable(
  'payment_notifications',
  {
    providerConfigId: uuid().notNull(),
    provider: text().notNull(),
    /** The provider's identifier of the event, once its signature is verified. */
    eventId: text(),
    providerRef: text(),
    status: text({ enum: PAYMENT_NOTIFICATION_STATUSES }).notNull(),
    /** The body as sent, before anything read it. */
    payload: text().notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull(),
    processedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'payment_notifications_provider_config_fk',
      columns: [table.storeId, table.providerConfigId],
      foreignColumns: [paymentProviderConfigs.storeId, paymentProviderConfigs.id],
    }).onDelete('cascade'),
    unique('payment_notifications_store_id_config_id_event_id_key').on(
      table.storeId,
      table.providerConfigId,
      table.eventId,
    ),
    index('payment_notifications_store_id_received_at_idx').on(table.storeId, table.receivedAt),
    check(
      'payment_notifications_status_check',
      sql`status IN ('received', 'verified', 'processed', 'ignored', 'rejected', 'duplicate')`,
    ),
  ],
);
