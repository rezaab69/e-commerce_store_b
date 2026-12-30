// Tables of the identity module (data model §3): merchant and staff accounts, their sessions, and
// the single-use tokens sent by email. Only the identity module reads or writes them (system
// architecture §6.3). Secrets are never stored: sessions and tokens keep the SHA-256 of the value
// the client holds, passwords an Argon2id hash. Timestamps have no database default: the writer
// sets them from its injected clock (engineering standards §3).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  inet,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { bytea, citext } from '../columns.ts';
import { platformSchema } from '../schemas.ts';

export const USER_STATUSES = ['active', 'disabled'] as const;

export const AUTH_TOKEN_KINDS = ['email_verification', 'password_reset'] as const;

/** Merchants and their staff; shoppers are `tenant.customers`. */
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
    /** When they said no to the emails that help a new store along (P7.9.2). */
    tipsStoppedAt: timestamp({ withTimezone: true }),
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
    /** The last time the person proved who they are; null for older sessions: when they began. */
    authenticatedAt: timestamp({ withTimezone: true }),
    /** When the second factor was given; null without one. */
    mfaAt: timestamp({ withTimezone: true }),
    /** The password was right and the code is awaited until then; such a session opens nothing. */
    pendingUntil: timestamp({ withTimezone: true }),
    /**
     * Set for a visit of platform staff to a store (`platform.impersonations`): the session opens
     * that store alone. Without a foreign key: the platform module's tables reference this one's.
     */
    impersonationId: uuid(),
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

/** The authenticator app of an account (IDN-009). */
export const userMfa = platformSchema.table('user_mfa', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** Sealed with a data key of its own (security §11). */
  secretEncrypted: bytea().notNull(),
  secretKeyId: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull(),
  /** Null until a first code proved that the app has the secret: until then nothing is asked. */
  confirmedAt: timestamp({ withTimezone: true }),
  /** The step of the last code accepted, so that no code works twice. */
  lastStep: bigint({ mode: 'number' }),
});

/** Single-use codes for whoever lost their authenticator app; shown once, kept as hashes. */
export const mfaRecoveryCodes = platformSchema.table(
  'mfa_recovery_codes',
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
  },
  (table) => [unique('mfa_recovery_codes_user_id_code_hash_key').on(table.userId, table.codeHash)],
);

/** Accounts at an external identity provider that open an account here (IDN-010). */
export const userIdentities = platformSchema.table(
  'user_identities',
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    issuer: text().notNull(),
    subject: text().notNull(),
    /** The address there, for the person to know the account by. */
    email: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('user_identities_issuer_subject_key').on(table.issuer, table.subject),
    index('user_identities_user_id_idx').on(table.userId),
  ],
);

/** Browsers an account was used from, known by a cookie: a new one is told by email. */
export const knownDevices = platformSchema.table(
  'known_devices',
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Hex SHA-256 of the random value in the cookie. */
    tokenHash: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('known_devices_user_id_token_hash_key').on(table.userId, table.tokenHash),
    index('known_devices_last_seen_at_idx').on(table.lastSeenAt),
  ],
);

export const SIGN_IN_OUTCOMES = ['succeeded', 'wrong_password', 'wrong_code'] as const;

export const SIGN_IN_METHODS = [
  'password',
  'app_code',
  'recovery_code',
  'external',
  'passkey',
] as const;

/** Sign-ins to an account, for its owner to look through; 90 days of them (security §9). */
export const signIns = platformSchema.table(
  'sign_ins',
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    outcome: text({ enum: SIGN_IN_OUTCOMES }).notNull(),
    method: text({ enum: SIGN_IN_METHODS }).notNull(),
    ip: inet(),
    userAgent: text(),
    occurredAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    index('sign_ins_user_id_occurred_at_idx').on(table.userId, table.occurredAt.desc(), table.id),
    index('sign_ins_occurred_at_idx').on(table.occurredAt),
    check('sign_ins_outcome_check', sql`outcome in ('succeeded', 'wrong_password', 'wrong_code')`),
    check(
      'sign_ins_method_check',
      sql`method in ('password', 'app_code', 'recovery_code', 'external', 'passkey')`,
    ),
  ],
);

/** Passkeys (IDN-011; P8.7.2): the public half of a key that a person's device holds. */
export const passkeys = platformSchema.table(
  'passkeys',
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    credentialId: text().notNull().unique('passkeys_credential_id_key'),
    publicKey: bytea().notNull(),
    counter: bigint({ mode: 'number' }).notNull(),
    transports: text().array().notNull(),
    name: text().notNull(),
    isSynced: boolean().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    lastUsedAt: timestamp({ withTimezone: true }),
  },
  (table) => [index('passkeys_user_id_idx').on(table.userId)],
);

/** What a passkey has to sign, once and within minutes; used ones are deleted. */
export const passkeyChallenges = platformSchema.table(
  'passkey_challenges',
  {
    challengeHash: text().primaryKey(),
    purpose: text({ enum: ['create', 'prove'] }).notNull(),
    userId: uuid().references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [index('passkey_challenges_expires_at_idx').on(table.expiresAt)],
);
