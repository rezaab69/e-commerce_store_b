// Tables of the apps module (data model §9; API-004; ADR-026): a store's API tokens, and how much each
// was used by day and operation. Timestamps have no database default: the writer sets them.
import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';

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
