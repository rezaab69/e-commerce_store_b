// The identity tables in PostgreSQL (data model §3), through the runtime role. They are control-
// plane tables, so no store setting applies; each unit of work is one transaction.
import type { Uuid } from '@sb/core';
import { authTokens, type RuntimeDatabase, sessions, users } from '@sb/db';
import { and, desc, eq, gt, inArray, isNull, lt, ne, or, type SQL } from 'drizzle-orm';

import type {
  EmailedTokenRepository,
  IdentityRepositories,
  IdentityStore,
  SessionRepository,
  StoredEmailedToken,
  StoredSession,
  User,
  UserRepository,
} from '../application/ports.ts';
import {
  asControlTransaction,
  type ControlTransaction,
} from '../../../runtime/database/control-transaction.ts';
import { recordPlatformAudit } from '../../../runtime/audit/audit-log.ts';
import { sessionIdleCutoff } from '../domain/sessions.ts';
import type { AccountCreationHooks } from './account-creation-hooks.ts';

type Transaction = Parameters<Parameters<RuntimeDatabase['transaction']>[0]>[0];

const userColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  locale: users.locale,
  status: users.status,
  passwordHash: users.passwordHash,
  emailVerifiedAt: users.emailVerifiedAt,
};

const sessionColumns = {
  id: sessions.id,
  userId: sessions.userId,
  ip: sessions.ip,
  userAgent: sessions.userAgent,
  createdAt: sessions.createdAt,
  lastSeenAt: sessions.lastSeenAt,
  expiresAt: sessions.expiresAt,
  revokedAt: sessions.revokedAt,
};

const tokenColumns = {
  id: authTokens.id,
  userId: authTokens.userId,
  kind: authTokens.kind,
  expiresAt: authTokens.expiresAt,
  usedAt: authTokens.usedAt,
};

export class PostgresIdentityStore implements IdentityStore {
  readonly #db: RuntimeDatabase;
  readonly #hooks: AccountCreationHooks;
  readonly #openTransaction: () => ControlTransaction | undefined;

  /**
   * `openTransaction` gives the transaction of the store request in progress, if any (the unit of
   * work's): work inside a request joins it, so the request holds one connection (§7.3).
   */
  constructor(
    db: RuntimeDatabase,
    hooks: AccountCreationHooks,
    openTransaction: () => ControlTransaction | undefined = () => undefined,
  ) {
    this.#db = db;
    this.#hooks = hooks;
    this.#openTransaction = openTransaction;
  }

  transaction<T>(work: (repositories: IdentityRepositories) => Promise<T>): Promise<T> {
    const open = this.#openTransaction();
    if (open !== undefined) return work(this.#repositories(open));
    return this.#db.transaction((tx) => work(this.#repositories(tx)));
  }

  #repositories(tx: Transaction): IdentityRepositories {
    return {
      users: userRepository(tx),
      sessions: sessionRepository(tx),
      tokens: tokenRepository(tx),
      announceAccountCreated: (account) => this.#hooks.run(asControlTransaction(tx), account),
      audit: {
        record: ({ actorId, ...entry }) =>
          recordPlatformAudit(asControlTransaction(tx), {
            ...entry,
            actor:
              actorId === null ? { type: 'anonymous', id: null } : { type: 'user', id: actorId },
            organizationId: null,
            storeId: null,
          }),
      },
    };
  }
}

// Verified boundary: these columns hold UUIDs that this module wrote.
function asUser(row: Omit<User, 'id'> & { readonly id: string }): User {
  return { ...row, id: row.id as Uuid };
}

function asSession(
  row: Omit<StoredSession, 'id' | 'userId'> & { readonly id: string; readonly userId: string },
): StoredSession {
  return { ...row, id: row.id as Uuid, userId: row.userId as Uuid };
}

function asToken(
  row: Omit<StoredEmailedToken, 'id' | 'userId'> & { readonly id: string; readonly userId: string },
): StoredEmailedToken {
  return { ...row, id: row.id as Uuid, userId: row.userId as Uuid };
}

function userRepository(tx: Transaction): UserRepository {
  const findOne = async (condition: SQL): Promise<User | null> => {
    const [row] = await tx.select(userColumns).from(users).where(condition).limit(1);
    return row === undefined ? null : asUser(row);
  };
  return {
    findByEmail: (email) => findOne(eq(users.email, email)),
    findById: (id) => findOne(eq(users.id, id)),
    findByIds: async (ids) => {
      const rows = await tx
        .select(userColumns)
        .from(users)
        .where(inArray(users.id, [...ids]));
      return rows.map(asUser);
    },
    insertIfAbsent: async (user) => {
      const [created] = await tx
        .insert(users)
        .values({
          id: user.id,
          email: user.email,
          name: user.name,
          locale: user.locale,
          status: 'active',
          passwordHash: user.passwordHash,
          createdAt: user.now,
          updatedAt: user.now,
        })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id });
      if (created !== undefined) return { id: created.id as Uuid, created: true };
      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, user.email))
        .limit(1);
      if (existing === undefined) throw new Error('The account that holds the email vanished');
      return { id: existing.id as Uuid, created: false };
    },
    setPasswordHash: async (id, passwordHash, now) => {
      await tx.update(users).set({ passwordHash, updatedAt: now }).where(eq(users.id, id));
    },
    markEmailVerified: async (id, now) => {
      await tx
        .update(users)
        .set({ emailVerifiedAt: now, updatedAt: now })
        .where(and(eq(users.id, id), isNull(users.emailVerifiedAt)));
    },
    recordSignIn: async (id, now) => {
      await tx.update(users).set({ lastSignInAt: now }).where(eq(users.id, id));
    },
  };
}

/** Not revoked, within its absolute lifetime and not idle too long (domain/sessions.ts). */
function activeAt(now: Date): SQL | undefined {
  return and(
    isNull(sessions.revokedAt),
    gt(sessions.expiresAt, now),
    gt(sessions.lastSeenAt, sessionIdleCutoff(now)),
  );
}

function sessionRepository(tx: Transaction): SessionRepository {
  return {
    deleteEndedBefore: async (cutoff) => {
      // The same rule as sessionEndedAt: revoked, expired or idle before the cutoff.
      const deleted = await tx
        .delete(sessions)
        .where(
          or(
            lt(sessions.revokedAt, cutoff),
            lt(sessions.expiresAt, cutoff),
            lt(sessions.lastSeenAt, sessionIdleCutoff(cutoff)),
          ),
        )
        .returning({ id: sessions.id });
      return deleted.length;
    },
    insert: async (session) => {
      await tx.insert(sessions).values({
        id: session.id,
        userId: session.userId,
        tokenHash: session.tokenHash,
        ip: session.ip,
        userAgent: session.userAgent,
        createdAt: session.createdAt,
        lastSeenAt: session.lastSeenAt,
        expiresAt: session.expiresAt,
        revokedAt: session.revokedAt,
      });
    },
    findByTokenHash: async (tokenHash) => {
      const [row] = await tx
        .select(sessionColumns)
        .from(sessions)
        .where(eq(sessions.tokenHash, tokenHash))
        .limit(1);
      return row === undefined ? null : asSession(row);
    },
    listActive: async (userId, now, limit) => {
      const rows = await tx
        .select(sessionColumns)
        .from(sessions)
        .where(and(eq(sessions.userId, userId), activeAt(now)))
        .orderBy(desc(sessions.lastSeenAt), desc(sessions.id))
        .limit(limit);
      return rows.map(asSession);
    },
    touch: async (id, now) => {
      await tx.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, id));
    },
    revoke: async (userId, id, now) => {
      const revoked = await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.id, id), eq(sessions.userId, userId), activeAt(now)))
        .returning({ id: sessions.id });
      return revoked.length > 0;
    },
    revokeAll: async (userId, now, except) => {
      const mine = and(eq(sessions.userId, userId), isNull(sessions.revokedAt));
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(except === undefined ? mine : and(mine, ne(sessions.id, except)));
    },
  };
}

function tokenRepository(tx: Transaction): EmailedTokenRepository {
  return {
    deleteSpentBefore: async (cutoff) => {
      const deleted = await tx
        .delete(authTokens)
        .where(or(lt(authTokens.usedAt, cutoff), lt(authTokens.expiresAt, cutoff)))
        .returning({ id: authTokens.id });
      return deleted.length;
    },
    insert: async (token) => {
      await tx.insert(authTokens).values({
        id: token.id,
        userId: token.userId,
        kind: token.kind,
        tokenHash: token.tokenHash,
        createdAt: token.createdAt,
        expiresAt: token.expiresAt,
        usedAt: token.usedAt,
      });
    },
    findByTokenHash: async (tokenHash) => {
      const [row] = await tx
        .select(tokenColumns)
        .from(authTokens)
        .where(eq(authTokens.tokenHash, tokenHash))
        .limit(1);
      return row === undefined ? null : asToken(row);
    },
    consume: async (id, now) => {
      const used = await tx
        .update(authTokens)
        .set({ usedAt: now })
        .where(and(eq(authTokens.id, id), isNull(authTokens.usedAt)))
        .returning({ id: authTokens.id });
      return used.length > 0;
    },
    retireUnused: async (userId, kind, now) => {
      await tx
        .update(authTokens)
        .set({ usedAt: now })
        .where(
          and(eq(authTokens.userId, userId), eq(authTokens.kind, kind), isNull(authTokens.usedAt)),
        );
    },
  };
}
