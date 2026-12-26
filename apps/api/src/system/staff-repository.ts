// The platform module's `StaffAdminRepository` on the system data source: only `sb_system` may write
// `platform.platform_staff` (data model §3). Each change and its audit entry share a transaction.
// The platform CLI (`pnpm platform staff …`) is its only user.
import type { Uuid } from '@sb/core';
import { impersonations, platformAuditLogs, platformStaff, sessions, users } from '@sb/db';
import type { SystemDatabase } from '@sb/db/system';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import type {
  StaffAdminRepository,
  StaffAdminTransaction,
  StaffMember,
} from '../modules/platform/application/ports.ts';
import { isStaffRole } from '../modules/platform/domain/staff-roles.ts';

type SystemTransaction = Parameters<Parameters<SystemDatabase['transaction']>[0]>[0];

const MEMBER_COLUMNS = {
  userId: platformStaff.userId,
  email: users.email,
  name: users.name,
  role: platformStaff.role,
  isActive: platformStaff.isActive,
  updatedAt: platformStaff.updatedAt,
};

function member(row: {
  userId: string;
  email: string;
  name: string;
  role: string;
  isActive: boolean;
  updatedAt: Date;
}): StaffMember {
  // The table's check constraint holds the same roles (staff-roles.test.ts).
  if (!isStaffRole(row.role)) throw new Error(`Unknown staff role in the database: ${row.role}`);
  return { ...row, userId: row.userId as Uuid, role: row.role };
}

function transactionOf(tx: SystemTransaction): StaffAdminTransaction {
  return {
    async findAccount(email) {
      const [row] = await tx
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      return row === undefined ? null : { ...row, id: row.id as Uuid };
    },
    async find(userId) {
      const [row] = await tx
        .select(MEMBER_COLUMNS)
        .from(platformStaff)
        .innerJoin(users, eq(users.id, platformStaff.userId))
        .where(eq(platformStaff.userId, userId))
        .limit(1);
      return row === undefined ? null : member(row);
    },
    async save({ userId, role, isActive, now }) {
      await tx
        .insert(platformStaff)
        .values({ userId, role, isActive, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: platformStaff.userId,
          set: { role, isActive, updatedAt: now },
        });
      // The console asks for the role at every request; a visit to a store's admin was allowed by
      // the role there was, so it ends here.
      const ended = await tx
        .update(impersonations)
        .set({ endedAt: now })
        .where(and(eq(impersonations.staffUserId, userId), isNull(impersonations.endedAt)))
        .returning({ id: impersonations.id });
      if (ended.length === 0) return;
      const visits = ended.map(({ id }) => id);
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(inArray(sessions.impersonationId, visits), isNull(sessions.revokedAt)));
    },
    async audit({ action, userId, summary, occurredAt }) {
      // A command run from a terminal: no request, address or user agent to record.
      await tx.insert(platformAuditLogs).values({
        occurredAt,
        actorType: 'system',
        actorId: null,
        action,
        resourceType: 'platform_staff',
        resourceId: userId,
        summary,
        ip: null,
        userAgent: null,
        requestId: null,
        organizationId: null,
        storeId: null,
      });
    },
  };
}

export class SystemStaffRepository implements StaffAdminRepository {
  readonly #db: SystemDatabase;

  constructor(db: SystemDatabase) {
    this.#db = db;
  }

  async list(): Promise<readonly StaffMember[]> {
    const rows = await this.#db
      .select(MEMBER_COLUMNS)
      .from(platformStaff)
      .innerJoin(users, eq(users.id, platformStaff.userId))
      .orderBy(asc(users.email));
    return rows.map(member);
  }

  transaction<T>(work: (transaction: StaffAdminTransaction) => Promise<T>): Promise<T> {
    return this.#db.transaction((tx) => work(transactionOf(tx)));
  }
}
