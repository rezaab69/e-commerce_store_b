// Tables of the platform module (data model §3): feature flags (PLT-005) and platform staff.
// Timestamps have no database default: the writer sets them from its injected clock.
import { sql } from 'drizzle-orm';
import { boolean, check, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { users } from '../identity/index.ts';
import { platformSchema } from '../schemas.ts';

export const PLATFORM_STAFF_ROLES = ['support', 'finance', 'trust_safety', 'admin'] as const;

/**
 * A switch for unfinished work (system architecture §14). Off while `enabled` is false; otherwise
 * on for the audiences of `rules` (stores, a percentage of stores, platform staff), or for
 * everyone when `rules` is null. The platform module checks the rules' shape when it writes them.
 */
export const featureFlags = platformSchema.table(
  'feature_flags',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    key: text().notNull().unique('feature_flags_key_key'),
    description: text().notNull(),
    enabled: boolean().notNull(),
    rules: jsonb(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  () => [
    check('feature_flags_key_check', sql`key ~ '^[a-z][a-z0-9_.-]{1,63}$'`),
    check('feature_flags_rules_check', sql`rules is null or jsonb_typeof(rules) = 'object'`),
  ],
);

/** The people who operate the platform; created by the platform CLI (P1-WP9). */
export const platformStaff = platformSchema.table(
  'platform_staff',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
      .unique('platform_staff_user_id_key'),
    role: text({ enum: PLATFORM_STAFF_ROLES }).notNull(),
    isActive: boolean().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  () => [
    check(
      'platform_staff_role_check',
      sql`role in ('support', 'finance', 'trust_safety', 'admin')`,
    ),
  ],
);
