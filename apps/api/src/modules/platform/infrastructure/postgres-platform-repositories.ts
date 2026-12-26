// The platform module's tables (data model §3): `feature_flags`, written with their audit entry
// in one transaction, and `platform_staff`, which this module only reads.
import type { Uuid } from '@sb/core';
import { featureFlags, platformStaff, type RuntimeDatabase } from '@sb/db';
import { and, asc, eq } from 'drizzle-orm';

import { recordPlatformAudit } from '../../../runtime/audit/audit-log.ts';
import { operatorActor, operatorNote } from '../../../runtime/audit/operator.ts';
import {
  asControlTransaction,
  type ControlTransaction,
} from '../../../runtime/database/control-transaction.ts';
import type {
  FlagRepository,
  FlagTransaction,
  StaffRepository,
  StoredFlag,
} from '../application/ports.ts';

const FLAG_COLUMNS = {
  id: featureFlags.id,
  key: featureFlags.key,
  description: featureFlags.description,
  enabled: featureFlags.enabled,
  rules: featureFlags.rules,
  updatedAt: featureFlags.updatedAt,
};

function stored(row: {
  id: string;
  key: string;
  description: string;
  enabled: boolean;
  rules: unknown;
  updatedAt: Date;
}): StoredFlag {
  // Verified boundary: ids are the UUIDs the database generated.
  return { ...row, id: row.id as Uuid };
}

function flagTransaction(tx: ControlTransaction): FlagTransaction {
  return {
    find: async (key) => {
      const [row] = await tx
        .select(FLAG_COLUMNS)
        .from(featureFlags)
        .where(eq(featureFlags.key, key));
      return row === undefined ? null : stored(row);
    },
    upsert: async (flag) => {
      const [row] = await tx
        .insert(featureFlags)
        .values({
          key: flag.key,
          description: flag.description,
          enabled: flag.enabled,
          rules: flag.rules,
          createdAt: flag.now,
          updatedAt: flag.now,
        })
        .onConflictDoUpdate({
          target: featureFlags.key,
          set: {
            description: flag.description,
            enabled: flag.enabled,
            rules: flag.rules,
            updatedAt: flag.now,
          },
        })
        .returning({ id: featureFlags.id });
      // Verified boundary: an upsert returns its row.
      return (row as { id: string }).id as Uuid;
    },
    remove: async (key) => {
      const [row] = await tx
        .delete(featureFlags)
        .where(eq(featureFlags.key, key))
        .returning({ id: featureFlags.id });
      return row === undefined ? null : (row.id as Uuid);
    },
    audit: (entry) =>
      recordPlatformAudit(tx, {
        action: entry.action,
        actor: operatorActor(entry.operator),
        resourceType: 'feature_flag',
        resourceId: entry.flagId,
        summary: { ...entry.summary, ...operatorNote(entry.operator) },
        occurredAt: entry.occurredAt,
        organizationId: null,
        storeId: null,
      }),
  };
}

export class PostgresFlagRepository implements FlagRepository {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  async list(): Promise<readonly StoredFlag[]> {
    const rows = await this.#db
      .select(FLAG_COLUMNS)
      .from(featureFlags)
      .orderBy(asc(featureFlags.key));
    return rows.map(stored);
  }

  transaction<T>(work: (transaction: FlagTransaction) => Promise<T>): Promise<T> {
    return this.#db.transaction((tx) => work(flagTransaction(asControlTransaction(tx))));
  }
}

export class PostgresStaffRepository implements StaffRepository {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  async isActiveStaff(userId: Uuid): Promise<boolean> {
    const rows = await this.#db
      .select({ id: platformStaff.id })
      .from(platformStaff)
      .where(and(eq(platformStaff.userId, userId), eq(platformStaff.isActive, true)));
    return rows.length > 0;
  }
}
