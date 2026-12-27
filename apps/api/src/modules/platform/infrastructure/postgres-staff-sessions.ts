// `platform.staff_sessions`: the sessions of the platform console, by the hash of their token.
import { createHash, randomBytes } from 'node:crypto';

import type { Uuid } from '@sb/core';
import { platformStaff, type RuntimeDatabase, staffSessions } from '@sb/db';
import { and, eq, isNull, lt } from 'drizzle-orm';

import { recordPlatformAudit } from '../../../runtime/audit/audit-log.ts';
import { asControlTransaction } from '../../../runtime/database/control-transaction.ts';
import type {
  SessionTokens,
  StaffSession,
  StaffSessionRepository,
  StaffSessionTransaction,
} from '../application/staff-sessions.ts';

const hash = (token: string): string => createHash('sha256').update(token).digest('hex');

export const staffSessionTokens: SessionTokens = {
  create() {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: hash(token) };
  },
  hash,
};

export class PostgresStaffSessions implements StaffSessionRepository {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  async find(tokenHash: string): Promise<StaffSession | null> {
    const [row] = await this.#db
      .select({
        id: staffSessions.id,
        userId: staffSessions.userId,
        createdAt: staffSessions.createdAt,
        lastSeenAt: staffSessions.lastSeenAt,
        expiresAt: staffSessions.expiresAt,
        pendingUntil: staffSessions.pendingUntil,
        endedAt: staffSessions.endedAt,
      })
      .from(staffSessions)
      .where(eq(staffSessions.tokenHash, tokenHash));
    // Verified boundary: ids are the UUIDs this module wrote.
    return row === undefined ? null : { ...row, id: row.id as Uuid, userId: row.userId as Uuid };
  }

  async touch(id: Uuid, now: Date): Promise<void> {
    await this.#db.update(staffSessions).set({ lastSeenAt: now }).where(eq(staffSessions.id, id));
  }

  async roleOf(userId: Uuid): ReturnType<StaffSessionRepository['roleOf']> {
    const [row] = await this.#db
      .select({ role: platformStaff.role })
      .from(platformStaff)
      .where(and(eq(platformStaff.userId, userId), eq(platformStaff.isActive, true)));
    return row?.role ?? null;
  }

  transaction<T>(work: (transaction: StaffSessionTransaction) => Promise<T>): Promise<T> {
    return this.#db.transaction((tx) =>
      work({
        async insert(session) {
          await tx.insert(staffSessions).values(session);
        },
        async end(id, now) {
          await tx
            .update(staffSessions)
            .set({ endedAt: now })
            .where(and(eq(staffSessions.id, id), isNull(staffSessions.endedAt)));
        },
        async forget(before) {
          await tx.delete(staffSessions).where(lt(staffSessions.expiresAt, before));
        },
        audit: ({ action, occurredAt, userId }) =>
          recordPlatformAudit(asControlTransaction(tx), {
            action,
            actor: { type: 'staff', id: userId },
            resourceType: 'platform_staff',
            resourceId: userId,
            occurredAt,
            organizationId: null,
            storeId: null,
          }),
      }),
    );
  }
}
