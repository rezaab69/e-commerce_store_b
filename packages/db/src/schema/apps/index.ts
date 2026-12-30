// Tables of the apps module (data model §9; API-004, API-006; ADR-026, ADR-027): a store's API tokens,
// and how much each was used by day and operation; the apps organizations make, in the control plane;
// and, in each store, which are installed, with their codes and tokens. A row of a store names its app
// without a foreign key into the control plane (system architecture §7.6). Timestamps have no database default: the writer sets them.
import { sql } from 'drizzle-orm';
import {
  check,
  date,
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

import { tenantTable } from '../../tenant-table.ts';
import { bytea } from '../columns.ts';
import { users } from '../identity/index.ts';
import { platformSchema } from '../schemas.ts';
import { organizations, stores } from '../tenancy/index.ts';

/** What an app adds to a store's pages (ADR-030), as the contracts have it. */
export interface StoredExtension {
  readonly kind: 'block' | 'embed' | 'pixel';
  readonly handle: string;
  readonly name: string;
  readonly url: string;
  readonly consent: 'none' | 'analytics' | 'marketing';
}

const extensions = () => jsonb().$type<readonly StoredExtension[]>().notNull().default([]);

/** A revoked token keeps its row, without a secret that works: the audit log names it. */
export const apiTokens = tenantTable(
  'api_tokens',
  {
    name: text().notNull(),
    permissions: text().array().notNull(),
    /** SHA-256 of the secret, which is stored nowhere. */
    tokenHash: text().notNull(),
    /** The secret's last four characters. */
    hint: text().notNull(),
    /** The secret before the last rotation, while it still works. */
    previousTokenHash: text(),
    previousExpiresAt: timestamp({ withTimezone: true }),
    /** Whoever made it; the account may be gone. */
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
    lastUsedAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex('api_tokens_store_id_token_hash_key').on(table.storeId, table.tokenHash),
    index('api_tokens_store_id_previous_token_hash_idx')
      .on(table.storeId, table.previousTokenHash)
      .where(sql`previous_token_hash is not null`),
    check('api_tokens_token_hash_check', sql`token_hash ~ '^[0-9a-f]{64}$'`),
    check(
      'api_tokens_previous_check',
      sql`(previous_token_hash is null) = (previous_expires_at is null)`,
    ),
    check('api_tokens_permissions_check', sql`cardinality(permissions) > 0`),
  ],
);

/** What a token called on a day (UTC): added to by every API process, up to a minute late. */
export const apiTokenUsage = tenantTable(
  'api_token_usage',
  {
    apiTokenId: uuid().notNull(),
    day: date({ mode: 'string' }).notNull(),
    /** The `operationId` of the route's contract. */
    operationId: text().notNull(),
    requests: integer().notNull(),
    /** Answers of 4xx except 429, of 429, and of 5xx. */
    refused: integer().notNull(),
    rateLimited: integer().notNull(),
    failed: integer().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'api_token_usage_api_token_fk',
      columns: [table.storeId, table.apiTokenId],
      foreignColumns: [apiTokens.storeId, apiTokens.id],
    }),
    unique('api_token_usage_store_id_api_token_id_day_operation_id_key').on(
      table.storeId,
      table.apiTokenId,
      table.day,
      table.operationId,
    ),
    check(
      'api_token_usage_counts_check',
      sql`requests >= refused + rate_limited + failed and least(refused, rate_limited, failed) >= 0`,
    ),
  ],
);

/** An OAuth client; its identifier is its `client_id`. One that is deleted keeps its name. */
export const apps = platformSchema.table(
  'apps',
  {
    id: uuid().primaryKey(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    kind: text().notNull(),
    /** The one store of a custom app. */
    storeId: uuid().references(() => stores.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    /** What it asks for, and the most it is ever given. */
    permissions: text().array().notNull(),
    redirectUrls: text().array().notNull(),
    embedUrl: text(),
    eventsUrl: text(),
    eventTopics: text().array().notNull(),
    extensions: extensions(),
    /** Sealed for this row (`appSecretContext`): it signs events and session tokens. */
    secretEncrypted: bytea().notNull(),
    secretKeyId: text().notNull(),
    /** The secret's last four characters. */
    secretHint: text().notNull(),
    previousSecretEncrypted: bytea(),
    previousSecretKeyId: text(),
    previousSecretExpiresAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index('apps_organization_id_idx').on(table.organizationId, table.createdAt),
    index('apps_store_id_idx').on(table.storeId),
    check(
      'apps_kind_check',
      sql`(kind = 'custom' and store_id is not null) or (kind = 'partner' and store_id is null)`,
    ),
    check('apps_permissions_check', sql`cardinality(permissions) > 0`),
    check(
      'apps_previous_check',
      sql`(previous_secret_encrypted is null) = (previous_secret_key_id is null) and (previous_secret_encrypted is null) = (previous_secret_expires_at is null)`,
    ),
  ],
);

export const APP_SUBMISSION_STATUSES = [
  'waiting',
  'reviewing',
  'accepted',
  'returned',
  'replaced',
  'withdrawn',
] as const;

/**
 * What a partner sent to be listed (P8-WP5; ADR-029): the listing's text, and what the app asked for
 * then. The accepted one of an app is its listing in the marketplace. Rows stay, as a history.
 */
export const appSubmissions = platformSchema.table(
  'app_submissions',
  {
    id: uuid().primaryKey(),
    appId: uuid()
      .notNull()
      .references(() => apps.id),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    name: text().notNull(),
    tagline: text().notNull(),
    description: text().notNull(),
    category: text().notNull(),
    installUrl: text().notNull(),
    supportEmail: text().notNull(),
    privacyUrl: text().notNull(),
    permissions: text().array().notNull(),
    eventTopics: text().array().notNull(),
    extensions: extensions(),
    status: text({ enum: APP_SUBMISSION_STATUSES }).notNull(),
    assignedTo: uuid().references(() => users.id, { onDelete: 'set null' }),
    /** What the platform says to the partner. */
    note: text(),
    decidedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('app_submissions_one_open_per_app_idx')
      .on(table.appId)
      .where(sql`status in ('waiting', 'reviewing')`),
    uniqueIndex('app_submissions_one_listing_per_app_idx')
      .on(table.appId)
      .where(sql`status = 'accepted'`),
    index('app_submissions_status_created_at_idx').on(table.status, table.createdAt, table.id),
    index('app_submissions_organization_id_idx').on(table.organizationId, table.createdAt),
    check(
      'app_submissions_status_check',
      sql`status in ('waiting', 'reviewing', 'accepted', 'returned', 'replaced', 'withdrawn')`,
    ),
    check(
      'app_submissions_decided_check',
      sql`status not in ('accepted', 'returned') or (decided_at is not null and note is not null)`,
    ),
    check('app_submissions_permissions_check', sql`cardinality(permissions) > 0`),
  ],
);

/** An app in the store. Once it is uninstalled the row stays: the audit log names it. */
export const appInstallations = tenantTable(
  'app_installations',
  {
    appId: uuid().notNull(),
    /** What somebody of the store agreed to. */
    permissions: text().array().notNull(),
    /** Those they agreed to, addresses included. */
    extensions: extensions(),
    /** The handles of the embeds and pixels that are switched on. */
    activeExtensions: text().array().notNull().default([]),
    installedBy: uuid().notNull(),
    installedAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
    /** When it last fetched a token. */
    lastUsedAt: timestamp({ withTimezone: true }),
    uninstalledAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex('app_installations_store_id_app_id_key')
      .on(table.storeId, table.appId)
      .where(sql`uninstalled_at is null`),
    check('app_installations_permissions_check', sql`cardinality(permissions) > 0`),
  ],
);

/** Somebody agreed; the app trades the code once, within a minute. Kept a day to notice a second use. */
export const appCodes = tenantTable(
  'app_codes',
  {
    appId: uuid().notNull(),
    codeHash: text().notNull(),
    redirectUrl: text().notNull(),
    /** Of PKCE, `S256`. */
    codeChallenge: text().notNull(),
    permissions: text().array().notNull(),
    extensions: extensions(),
    grantedBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
  },
  (table) => [unique('app_codes_store_id_code_hash_key').on(table.storeId, table.codeHash)],
);

/** Hashes only. An access token works until it ends; a refresh token until it is replaced. */
export const appTokens = tenantTable(
  'app_tokens',
  {
    appInstallationId: uuid().notNull(),
    kind: text().notNull(),
    tokenHash: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    /** Of a refresh token: when the next one was given for it. */
    replacedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'app_tokens_app_installation_fk',
      columns: [table.storeId, table.appInstallationId],
      foreignColumns: [appInstallations.storeId, appInstallations.id],
    }).onDelete('cascade'),
    unique('app_tokens_store_id_token_hash_key').on(table.storeId, table.tokenHash),
    index('app_tokens_store_id_app_installation_id_idx').on(table.storeId, table.appInstallationId),
    check('app_tokens_kind_check', sql`kind in ('access', 'refresh')`),
    check('app_tokens_replaced_check', sql`replaced_at is null or kind = 'refresh'`),
  ],
);
