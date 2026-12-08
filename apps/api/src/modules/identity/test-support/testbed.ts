// In-memory adapters of the identity ports, for the use-case unit tests (testing strategy §7).
// The store runs work without isolation or rollback; atomicity is proven by the integration tests
// against PostgreSQL.
import { createUuidV7Generator, type ManualClock, manualClock, type Uuid } from '@sb/core';

import type {
  AccountEmail,
  AccountEmailKind,
  CreatedAccount,
  EmailedTokenRepository,
  IdentityAuditEntry,
  IdentityDependencies,
  IdentityRepositories,
  IdentityStore,
  SessionRepository,
  StoredEmailedToken,
  StoredSession,
  User,
  UserRepository,
} from '../application/ports.ts';
import { isSessionActive, sessionEndedAt, tokenSpentAt } from '../domain/sessions.ts';
import { InProcessAttemptLimiter } from '../infrastructure/in-process-attempt-limiter.ts';

type UserRow = User & { readonly lastSignInAt: Date | null; readonly updatedAt: Date };
type SessionRow = StoredSession & { readonly tokenHash: string };
type TokenRow = StoredEmailedToken & { readonly tokenHash: string; readonly createdAt: Date };

function update<K, V>(map: Map<K, V>, key: K, change: (row: V) => V): void {
  const row = map.get(key);
  if (row !== undefined) map.set(key, change(row));
}

class InMemoryIdentityStore implements IdentityStore {
  readonly users = new Map<Uuid, UserRow>();
  readonly sessions = new Map<Uuid, SessionRow>();
  readonly tokens = new Map<Uuid, TokenRow>();
  readonly announced: CreatedAccount[] = [];
  readonly audited: IdentityAuditEntry[] = [];
  readonly #repositories: IdentityRepositories;

  constructor() {
    this.#repositories = {
      users: userRepository(this.users),
      sessions: sessionRepository(this.sessions),
      tokens: tokenRepository(this.tokens),
      announceAccountCreated: (account) => {
        this.announced.push(account);
        return Promise.resolve();
      },
      audit: {
        record: (entry) => {
          this.audited.push(entry);
          return Promise.resolve();
        },
      },
    };
  }

  transaction<T>(work: (repositories: IdentityRepositories) => Promise<T>): Promise<T> {
    return work(this.#repositories);
  }
}

function userRepository(users: Map<Uuid, UserRow>): UserRepository {
  const byEmail = (email: string): UserRow | undefined =>
    [...users.values()].find((user) => user.email.toLowerCase() === email.toLowerCase());
  return {
    findByEmail: (email) => Promise.resolve(byEmail(email) ?? null),
    findById: (id) => Promise.resolve(users.get(id) ?? null),
    findByIds: (ids) =>
      Promise.resolve(
        ids.flatMap((id) => {
          const user = users.get(id);
          return user === undefined ? [] : [user];
        }),
      ),
    insertIfAbsent: (user) => {
      const existing = byEmail(user.email);
      if (existing !== undefined) return Promise.resolve({ id: existing.id, created: false });
      users.set(user.id, {
        id: user.id,
        email: user.email,
        name: user.name,
        locale: user.locale,
        status: 'active',
        passwordHash: user.passwordHash,
        emailVerifiedAt: null,
        lastSignInAt: null,
        updatedAt: user.now,
      });
      return Promise.resolve({ id: user.id, created: true });
    },
    setPasswordHash: (id, passwordHash, now) => {
      update(users, id, (user) => ({ ...user, passwordHash, updatedAt: now }));
      return Promise.resolve();
    },
    markEmailVerified: (id, now) => {
      update(users, id, (user) => ({ ...user, emailVerifiedAt: user.emailVerifiedAt ?? now }));
      return Promise.resolve();
    },
    recordSignIn: (id, now) => {
      update(users, id, (user) => ({ ...user, lastSignInAt: now }));
      return Promise.resolve();
    },
  };
}

function sessionRepository(sessions: Map<Uuid, SessionRow>): SessionRepository {
  return {
    deleteEndedBefore: (cutoff) => {
      let deleted = 0;
      for (const [id, session] of sessions) {
        const ended = sessionEndedAt(session, cutoff);
        if (ended !== null && ended < cutoff) {
          sessions.delete(id);
          deleted += 1;
        }
      }
      return Promise.resolve(deleted);
    },
    insert: (session) => {
      sessions.set(session.id, session);
      return Promise.resolve();
    },
    findByTokenHash: (tokenHash) =>
      Promise.resolve([...sessions.values()].find((row) => row.tokenHash === tokenHash) ?? null),
    listActive: (userId, now, limit) =>
      Promise.resolve(
        [...sessions.values()]
          .filter((row) => row.userId === userId && isSessionActive(row, now))
          .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
          .slice(0, limit),
      ),
    touch: (id, now) => {
      update(sessions, id, (row) => ({ ...row, lastSeenAt: now }));
      return Promise.resolve();
    },
    revoke: (userId, id, now) => {
      const row = sessions.get(id);
      if (row?.userId !== userId || !isSessionActive(row, now)) return Promise.resolve(false);
      sessions.set(id, { ...row, revokedAt: now });
      return Promise.resolve(true);
    },
    revokeAll: (userId, now, except) => {
      for (const row of sessions.values()) {
        if (row.userId === userId && row.id !== except && row.revokedAt === null) {
          sessions.set(row.id, { ...row, revokedAt: now });
        }
      }
      return Promise.resolve();
    },
  };
}

function tokenRepository(tokens: Map<Uuid, TokenRow>): EmailedTokenRepository {
  return {
    deleteSpentBefore: (cutoff) => {
      let deleted = 0;
      for (const [id, token] of tokens) {
        if (tokenSpentAt(token) < cutoff) {
          tokens.delete(id);
          deleted += 1;
        }
      }
      return Promise.resolve(deleted);
    },
    insert: (token) => {
      tokens.set(token.id, token);
      return Promise.resolve();
    },
    findByTokenHash: (tokenHash) =>
      Promise.resolve([...tokens.values()].find((row) => row.tokenHash === tokenHash) ?? null),
    consume: (id, now) => {
      const row = tokens.get(id);
      if (row?.usedAt !== null) return Promise.resolve(false);
      tokens.set(id, { ...row, usedAt: now });
      return Promise.resolve(true);
    },
    retireUnused: (userId, kind, now) => {
      for (const row of tokens.values()) {
        if (row.userId === userId && row.kind === kind && row.usedAt === null) {
          tokens.set(row.id, { ...row, usedAt: now });
        }
      }
      return Promise.resolve();
    },
  };
}

/** The ports and the recordings tests inspect. */
export interface IdentityTestbed {
  readonly deps: IdentityDependencies;
  readonly store: InMemoryIdentityStore;
  readonly clock: ManualClock;
  readonly limiter: InProcessAttemptLimiter;
  /** Account emails the use cases asked for. */
  readonly emailRequests: { kind: AccountEmailKind; userId: Uuid }[];
  readonly sentEmails: AccountEmail[];
  /** Each delay the use cases waited. */
  readonly delays: number[];
  /** Each stored hash a password was verified against; `null` is the decoy. */
  readonly verifications: (string | null)[];
  /** Accounts sign-up announced to other modules. */
  readonly announcedAccounts: readonly CreatedAccount[];
}

/** The password the fake checker reports as breached. */
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password -- a test fixture, the input the fake checker reports as breached; no credential
export const BREACHED_PASSWORD = 'password1234';

/** The bot-challenge response the fake accepts. */
export const HUMAN = 'human';

export function identityTestbed(start = '2026-11-22T10:00:00.000Z'): IdentityTestbed {
  const clock = manualClock(start);
  const store = new InMemoryIdentityStore();
  const limiter = new InProcessAttemptLimiter(clock);
  const emailRequests: { kind: AccountEmailKind; userId: Uuid }[] = [];
  const sentEmails: AccountEmail[] = [];
  const delays: number[] = [];
  const verifications: (string | null)[] = [];
  let tokenCount = 0;
  const deps: IdentityDependencies = {
    store,
    clock,
    ids: createUuidV7Generator({ clock }),
    hasher: {
      hash: (password) => Promise.resolve(`fake:${password}`),
      verify: (stored, password) => {
        verifications.push(stored);
        return Promise.resolve(stored === `fake:${password}` || stored === `legacy:${password}`);
      },
      needsRehash: (stored) => stored.startsWith('legacy:'),
    },
    breached: { isBreached: (password) => Promise.resolve(password === BREACHED_PASSWORD) },
    bot: { verify: (response) => Promise.resolve(response === HUMAN) },
    limiter,
    tokens: {
      create: () => {
        tokenCount += 1;
        const token = `token-${String(tokenCount)}`;
        return { token, hash: `hash(${token})` };
      },
      hash: (token) => `hash(${token})`,
    },
    emailRequests: {
      request: (kind, userId) => {
        emailRequests.push({ kind, userId });
        return Promise.resolve();
      },
    },
    emailSender: {
      send: (email) => {
        sentEmails.push(email);
        return Promise.resolve();
      },
    },
    links: {
      verifyEmail: (token) => `https://admin.test/verify-email#token=${token}`,
      resetPassword: (token) => `https://admin.test/reset-password#token=${token}`,
      signIn: () => 'https://admin.test/sign-in',
    },
    sleep: (milliseconds) => {
      delays.push(milliseconds);
      return Promise.resolve();
    },
    locales: ['en'],
  };
  return {
    deps,
    store,
    clock,
    limiter,
    emailRequests,
    sentEmails,
    delays,
    verifications,
    announcedAccounts: store.announced,
  };
}
