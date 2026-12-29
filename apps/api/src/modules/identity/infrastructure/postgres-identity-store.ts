// The identity tables in PostgreSQL (data model §3), through the runtime role. They are control-
// plane tables, so no store setting applies; each unit of work is one transaction.
import type { Uuid } from '@sb/core';
import {
  authTokens,
  knownDevices,
  mfaRecoveryCodes,
  passkeyChallenges,
  passkeys,
  type RuntimeDatabase,
  impersonations,
  sessions,
  signIns,
  userIdentities,
  userMfa,
  users,
} from '@sb/db';
import {
  and,
  count,
  desc,
  eq,
  gte,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

import type {
  DeviceRepository,
  EmailedTokenRepository,
  ExternalAccountRepository,
  IdentityRepositories,
  IdentityStore,
  PasskeyRepository,
  SecondFactorRepository,
  SessionRepository,
  SignInRecord,
  SignInRepository,
  StoredEmailedToken,
  StoredSession,
  SupportVisit,
  SupportVisitRepository,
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
  wantsTips: sql<boolean>`${users.tipsStoppedAt} is null`,
  hasSecondFactor: sql<boolean>`exists (
    select 1 from ${userMfa}
    where ${userMfa.userId} = ${users.id} and ${userMfa.confirmedAt} is not null
  )`,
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
  authenticatedAt: sessions.authenticatedAt,
  mfaAt: sessions.mfaAt,
  pendingUntil: sessions.pendingUntil,
  visitId: impersonations.id,
  visitStoreId: impersonations.storeId,
  visitElevated: impersonations.elevated,
};

const visitColumns = {
  id: impersonations.id,
  staffUserId: impersonations.staffUserId,
  storeId: impersonations.storeId,
  reason: impersonations.reason,
  elevated: impersonations.elevated,
  createdAt: impersonations.createdAt,
  expiresAt: impersonations.expiresAt,
  codeExpiresAt: impersonations.codeExpiresAt,
  codeUsedAt: impersonations.codeUsedAt,
  endedAt: impersonations.endedAt,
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
      secondFactors: secondFactorRepository(tx),
      signIns: signInRepository(tx),
      devices: deviceRepository(tx),
      externalAccounts: externalAccountRepository(tx),
      passkeys: passkeyRepository(tx),
      visits: visitRepository(tx),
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

function asSession({
  visitId,
  visitStoreId,
  visitElevated,
  ...row
}: Omit<StoredSession, 'id' | 'userId' | 'support'> & {
  readonly id: string;
  readonly userId: string;
  readonly visitId: string | null;
  readonly visitStoreId: string | null;
  readonly visitElevated: boolean | null;
}): StoredSession {
  return {
    ...row,
    id: row.id as Uuid,
    userId: row.userId as Uuid,
    support:
      visitId === null || visitStoreId === null
        ? null
        : {
            visitId: visitId as Uuid,
            storeId: visitStoreId as Uuid,
            elevated: visitElevated === true,
          },
  };
}

function asVisit(
  row: Omit<SupportVisit, 'id' | 'staffUserId' | 'storeId'> & {
    readonly id: string;
    readonly staffUserId: string;
    readonly storeId: string;
  },
): SupportVisit {
  return {
    ...row,
    id: row.id as Uuid,
    staffUserId: row.staffUserId as Uuid,
    storeId: row.storeId as Uuid,
  };
}

function visitRepository(tx: Transaction): SupportVisitRepository {
  const findOne = async (condition: SQL): Promise<SupportVisit | null> => {
    const [row] = await tx.select(visitColumns).from(impersonations).where(condition).limit(1);
    return row === undefined ? null : asVisit(row);
  };
  return {
    insert: async (visit) => {
      await tx.insert(impersonations).values({ ...visit });
    },
    find: (id) => findOne(eq(impersonations.id, id)),
    findByCode: (codeHash) => findOne(eq(impersonations.codeHash, codeHash)),
    useCode: async (id, now) => {
      const used = await tx
        .update(impersonations)
        .set({ codeUsedAt: now })
        .where(
          and(
            eq(impersonations.id, id),
            isNull(impersonations.codeUsedAt),
            isNull(impersonations.endedAt),
          ),
        )
        .returning({ id: impersonations.id });
      return used.length > 0;
    },
    end: async (id, now) => {
      const ended = await tx
        .update(impersonations)
        .set({ endedAt: now })
        .where(and(eq(impersonations.id, id), isNull(impersonations.endedAt)))
        .returning({ id: impersonations.id });
      return ended.length > 0;
    },
  };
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
    setPreferences: async (id, { locale, tips }, now) => {
      await tx
        .update(users)
        .set({ locale, tipsStoppedAt: tips ? null : now, updatedAt: now })
        .where(eq(users.id, id));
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
        authenticatedAt: session.authenticatedAt,
        mfaAt: session.mfaAt,
        pendingUntil: session.pendingUntil,
        impersonationId: session.support?.visitId ?? null,
      });
    },
    findByTokenHash: async (tokenHash) => {
      const [row] = await tx
        .select(sessionColumns)
        .from(sessions)
        .leftJoin(impersonations, eq(impersonations.id, sessions.impersonationId))
        .where(eq(sessions.tokenHash, tokenHash))
        .limit(1);
      return row === undefined ? null : asSession(row);
    },
    listActive: async (userId, now, limit) => {
      const rows = await tx
        .select(sessionColumns)
        .from(sessions)
        .leftJoin(impersonations, eq(impersonations.id, sessions.impersonationId))
        .where(and(eq(sessions.userId, userId), isNull(sessions.pendingUntil), activeAt(now)))
        .orderBy(desc(sessions.lastSeenAt), desc(sessions.id))
        .limit(limit);
      return rows.map(asSession);
    },
    touch: async (id, now) => {
      await tx.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, id));
    },
    confirm: async (id, now, secondFactor) => {
      await tx
        .update(sessions)
        .set({ authenticatedAt: now, ...(secondFactor ? { mfaAt: now } : {}) })
        .where(eq(sessions.id, id));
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
    revokeVisit: async (visitId, now) => {
      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.impersonationId, visitId), isNull(sessions.revokedAt)));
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

function secondFactorRepository(tx: Transaction): SecondFactorRepository {
  return {
    find: async (userId) => {
      const [row] = await tx.select().from(userMfa).where(eq(userMfa.userId, userId)).limit(1);
      if (row === undefined) return null;
      return {
        userId,
        sealed: { ciphertext: row.secretEncrypted, keyId: row.secretKeyId },
        createdAt: row.createdAt,
        confirmedAt: row.confirmedAt,
        lastStep: row.lastStep,
      };
    },
    enroll: async ({ userId, sealed, createdAt }) => {
      const secret = { secretEncrypted: sealed.ciphertext, secretKeyId: sealed.keyId, createdAt };
      const enrolled = await tx
        .insert(userMfa)
        .values({ userId, ...secret })
        .onConflictDoUpdate({
          target: userMfa.userId,
          set: secret,
          setWhere: isNull(userMfa.confirmedAt),
        })
        .returning({ userId: userMfa.userId });
      return enrolled.length > 0;
    },
    confirm: async (userId, createdAt, step, now) => {
      const confirmed = await tx
        .update(userMfa)
        .set({ confirmedAt: now, lastStep: step })
        .where(
          and(
            eq(userMfa.userId, userId),
            eq(userMfa.createdAt, createdAt),
            isNull(userMfa.confirmedAt),
          ),
        )
        .returning({ userId: userMfa.userId });
      return confirmed.length > 0;
    },
    useStep: async (userId, step) => {
      const used = await tx
        .update(userMfa)
        .set({ lastStep: step })
        .where(
          and(
            eq(userMfa.userId, userId),
            isNotNull(userMfa.confirmedAt),
            or(isNull(userMfa.lastStep), lt(userMfa.lastStep, step)),
          ),
        )
        .returning({ userId: userMfa.userId });
      return used.length > 0;
    },
    remove: async (userId) => {
      await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
      const removed = await tx
        .delete(userMfa)
        .where(eq(userMfa.userId, userId))
        .returning({ userId: userMfa.userId });
      return removed.length > 0;
    },
    replaceRecoveryCodes: async (userId, codes, now) => {
      await tx.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, userId));
      await tx
        .insert(mfaRecoveryCodes)
        .values(codes.map(({ id, hash }) => ({ id, userId, codeHash: hash, createdAt: now })));
    },
    useRecoveryCode: async (userId, hash, now) => {
      const used = await tx
        .update(mfaRecoveryCodes)
        .set({ usedAt: now })
        .where(
          and(
            eq(mfaRecoveryCodes.userId, userId),
            eq(mfaRecoveryCodes.codeHash, hash),
            isNull(mfaRecoveryCodes.usedAt),
          ),
        )
        .returning({ id: mfaRecoveryCodes.id });
      return used.length > 0;
    },
    recoveryCodesLeft: async (userId) => {
      const [row] = await tx
        .select({ left: count() })
        .from(mfaRecoveryCodes)
        .where(and(eq(mfaRecoveryCodes.userId, userId), isNull(mfaRecoveryCodes.usedAt)));
      return row?.left ?? 0;
    },
  };
}

function asSignIn(row: typeof signIns.$inferSelect): SignInRecord {
  return { ...row, id: row.id as Uuid, userId: row.userId as Uuid };
}

function signInRepository(tx: Transaction): SignInRepository {
  return {
    record: async (signIn) => {
      await tx.insert(signIns).values(signIn);
    },
    find: async (id) => {
      const [row] = await tx.select().from(signIns).where(eq(signIns.id, id)).limit(1);
      return row === undefined ? null : asSignIn(row);
    },
    listSince: async (userId, since, limit) => {
      const rows = await tx
        .select()
        .from(signIns)
        .where(and(eq(signIns.userId, userId), gte(signIns.occurredAt, since)))
        .orderBy(desc(signIns.occurredAt), desc(signIns.id))
        .limit(limit);
      return rows.map(asSignIn);
    },
    deleteBefore: async (cutoff) => {
      const deleted = await tx
        .delete(signIns)
        .where(lt(signIns.occurredAt, cutoff))
        .returning({ id: signIns.id });
      return deleted.length;
    },
  };
}

function deviceRepository(tx: Transaction): DeviceRepository {
  return {
    touch: async (userId, tokenHash, now) => {
      const known = await tx
        .update(knownDevices)
        .set({ lastSeenAt: now })
        .where(and(eq(knownDevices.userId, userId), eq(knownDevices.tokenHash, tokenHash)))
        .returning({ id: knownDevices.id });
      return known.length > 0;
    },
    remember: async ({ id, userId, tokenHash, now }) => {
      await tx
        .insert(knownDevices)
        .values({ id, userId, tokenHash, createdAt: now, lastSeenAt: now })
        .onConflictDoNothing();
    },
    count: async (userId) => {
      const [row] = await tx
        .select({ known: count() })
        .from(knownDevices)
        .where(eq(knownDevices.userId, userId));
      return row?.known ?? 0;
    },
    forgetSeenBefore: async (cutoff) => {
      const deleted = await tx
        .delete(knownDevices)
        .where(lt(knownDevices.lastSeenAt, cutoff))
        .returning({ id: knownDevices.id });
      return deleted.length;
    },
  };
}

function externalAccountRepository(tx: Transaction): ExternalAccountRepository {
  return {
    find: async (issuer, subject) => {
      const [row] = await tx
        .select()
        .from(userIdentities)
        .where(and(eq(userIdentities.issuer, issuer), eq(userIdentities.subject, subject)))
        .limit(1);
      return row === undefined ? null : { ...row, id: row.id as Uuid, userId: row.userId as Uuid };
    },
    link: async (account) => {
      await tx.insert(userIdentities).values(account);
    },
    listFor: async (userId) => {
      const rows = await tx
        .select()
        .from(userIdentities)
        .where(eq(userIdentities.userId, userId))
        .orderBy(userIdentities.createdAt, userIdentities.id);
      return rows.map((row) => ({ ...row, id: row.id as Uuid, userId: row.userId as Uuid }));
    },
    remove: async (userId, id) => {
      const removed = await tx
        .delete(userIdentities)
        .where(and(eq(userIdentities.id, id), eq(userIdentities.userId, userId)))
        .returning({ id: userIdentities.id });
      return removed.length > 0;
    },
  };
}

function passkeyRepository(tx: Transaction): PasskeyRepository {
  const asPasskey = (row: typeof passkeys.$inferSelect) => ({
    ...row,
    // Verified boundary: the columns are uuid.
    id: row.id as Uuid,
    userId: row.userId as Uuid,
  });
  return {
    listFor: async (userId) => {
      const rows = await tx
        .select()
        .from(passkeys)
        .where(eq(passkeys.userId, userId))
        .orderBy(passkeys.createdAt, passkeys.id);
      return rows.map(asPasskey);
    },
    find: async (credentialId) => {
      const [row] = await tx
        .select()
        .from(passkeys)
        .where(eq(passkeys.credentialId, credentialId))
        .limit(1);
      return row === undefined ? null : asPasskey(row);
    },
    add: async (passkey) => {
      const added = await tx
        .insert(passkeys)
        .values({ ...passkey, transports: [...passkey.transports] })
        .onConflictDoNothing()
        .returning({ id: passkeys.id });
      return added.length > 0;
    },
    use: async (id, { counter, isSynced }, now) => {
      const used = await tx
        .update(passkeys)
        .set({ counter, isSynced, lastUsedAt: now })
        // An authenticator that counts never repeats a number; most passkeys always say 0.
        .where(and(eq(passkeys.id, id), counter === 0 ? undefined : lt(passkeys.counter, counter)))
        .returning({ id: passkeys.id });
      return used.length > 0;
    },
    remove: async (userId, id) => {
      const removed = await tx
        .delete(passkeys)
        .where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)))
        .returning({ id: passkeys.id });
      return removed.length > 0;
    },
    removeAll: async (userId) => {
      const removed = await tx
        .delete(passkeys)
        .where(eq(passkeys.userId, userId))
        .returning({ id: passkeys.id });
      return removed.length;
    },
    keepChallenge: async ({ hash, purpose, userId, expiresAt }) => {
      await tx
        .insert(passkeyChallenges)
        .values({ challengeHash: hash, purpose, userId, expiresAt });
    },
    takeChallenge: async ({ hash, purpose, userId, now }) => {
      const taken = await tx
        .delete(passkeyChallenges)
        .where(
          and(
            eq(passkeyChallenges.challengeHash, hash),
            eq(passkeyChallenges.purpose, purpose),
            userId === null
              ? isNull(passkeyChallenges.userId)
              : eq(passkeyChallenges.userId, userId),
            gt(passkeyChallenges.expiresAt, now),
          ),
        )
        .returning({ hash: passkeyChallenges.challengeHash });
      return taken.length > 0;
    },
    deleteChallengesBefore: async (cutoff) => {
      const deleted = await tx
        .delete(passkeyChallenges)
        .where(lt(passkeyChallenges.expiresAt, cutoff))
        .returning({ hash: passkeyChallenges.challengeHash });
      return deleted.length;
    },
  };
}
