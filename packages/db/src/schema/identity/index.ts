// Tables of the identity module (data model §3): merchant and staff accounts, their sessions, and
// the single-use tokens sent by email. Only the identity module reads or writes them (system
// architecture §6.3). Secrets are never stored: sessions and tokens keep the SHA-256 of the value
// the client holds, passwords an Argon2id hash. Timestamps have no database default: the writer
// sets them from its injected clock (engineering standards §3).
import { sql } from 'drizzle-orm';
import { check, customType, index, inet, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { platformSchema } from '../schemas.ts';

/** Case-insensitive text (data model §1.4), from the `citext` extension of the bootstrap. */
const citext = customType<{ data: string }>({ dataType: () => 'citext' });

export const USER_STATUSES = ['active', 'disabled'] as const;

export const AUTH_TOKEN_KINDS = ['email_verification', 'password_reset'] as const;

/** Merchants and their staff; shoppers are `tenant.customers`. Columns for MFA arrive in P7. */
export const users = platformSchema.table(
  'users',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    email: citext().notNull().unique('users_email_key'),
    emailVerifiedAt: timestamp({ withTimezone: true }),
    /** A PHC string: `$argon2id$v=19$m=…,t=…,p=…$<salt>$<hash>`, so parameters can be upgraded. */
    passwordHash: text().notNull(),
    name: text().notNull(),
    locale: text().notNull(),
    status: text({ enum: USER_STATUSES }).notNull(),
    lastSignInAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  () => [check('users_status_check', sql`status in ('active', 'disabled')`)],
);

/** Server-side sessions behind the `__Host-` cookie (security §5.1). */
export const sessions = platformSchema.table(
  'sessions',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Hex SHA-256 of the 256-bit token in the cookie. */
    tokenHash: text().notNull().unique('sessions_token_hash_key'),
    ip: inet(),
    userAgent: text(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull(),
    /** The absolute lifetime; the idle timeout is measured from `last_seen_at`. */
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (table) => [index('sessions_user_id_idx').on(table.userId, table.lastSeenAt)],
);

/** Single-use tokens sent by email: email verification (24 h) and password reset (60 min). */
export const authTokens = platformSchema.table(
  'auth_tokens',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text({ enum: AUTH_TOKEN_KINDS }).notNull(),
    /** Hex SHA-256 of the 256-bit token in the emailed link. */
    tokenHash: text().notNull().unique('auth_tokens_token_hash_key'),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index('auth_tokens_user_id_kind_idx').on(table.userId, table.kind),
    check('auth_tokens_kind_check', sql`kind in ('email_verification', 'password_reset')`),
  ],
);
