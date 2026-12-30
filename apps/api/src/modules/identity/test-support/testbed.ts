// In-memory adapters of the identity ports, for the use-case unit tests (testing strategy §7).
// The store runs work without isolation or rollback; atomicity is proven by the integration tests
// against PostgreSQL.
import { createUuidV7Generator, type ManualClock, manualClock, type Uuid } from '@sb/core';

import type {
  AccountEmail,
  AccountEmailKind,
  DeviceRepository,
  ExternalAccount,
  ExternalAccountRepository,
  ExternalIdentityProvider,
  CreatedAccount,
  EmailedTokenRepository,
  IdentityAuditEntry,
  IdentityDependencies,
  IdentityRepositories,
  IdentityStore,
  SecondFactor,
  SecondFactorRepository,
  SessionRepository,
  SignInRecord,
  SignInRepository,
  StoredEmailedToken,
  StoredPasskey,
  StoredSession,
  MerchantLog,
  PasskeyRepository,
  SupportVisit,
  SupportVisitRepository,
  User,
  UserRepository,
} from '../application/ports.ts';
import { isSessionActive, sessionEndedAt, tokenSpentAt } from '../domain/sessions.ts';
import { InProcessAttemptLimiter } from '../infrastructure/in-process-attempt-limiter.ts';
import { WebAuthnCeremonies } from '../infrastructure/webauthn-ceremonies.ts';

/** Where the passkeys of the tests belong. */
export const ADMIN_URL = 'https://admin.example.com';

type UserRow = User & { readonly lastSignInAt: Date | null; readonly updatedAt: Date };
type SessionRow = StoredSession & { readonly tokenHash: string };
type VisitRow = SupportVisit & { readonly codeHash: string };
type FactorRow = SecondFactor & { readonly codes: Map<string, boolean> };
type Challenge = Parameters<PasskeyRepository['keepChallenge']>[0];
type TokenRow = StoredEmailedToken & { readonly tokenHash: string; readonly createdAt: Date };

function update<K, V>(map: Map<K, V>, key: K, change: (row: V) => V): void {
  const row = map.get(key);
  if (row !== undefined) map.set(key, change(row));
}

class InMemoryIdentityStore implements IdentityStore {
  readonly users = new Map<Uuid, UserRow>();
  readonly sessions = new Map<Uuid, SessionRow>();
  readonly tokens = new Map<Uuid, TokenRow>();
  readonly factors = new Map<Uuid, FactorRow>();
  readonly signIns: SignInRecord[] = [];
  /** `<user>:<token hash>` to when it was last seen. */
  readonly devices = new Map<string, Date>();
  readonly externalAccounts = new Map<Uuid, ExternalAccount>();
  readonly passkeys = new Map<Uuid, StoredPasskey>();
  readonly challenges = new Map<string, Challenge>();
  readonly visits = new Map<Uuid, VisitRow>();
  readonly announced: CreatedAccount[] = [];
  readonly audited: IdentityAuditEntry[] = [];
  readonly #repositories: IdentityRepositories;

  constructor() {
    this.#repositories = {
      users: userRepository(this.users, this.factors),
      sessions: sessionRepository(this.sessions),
      tokens: tokenRepository(this.tokens),
      secondFactors: secondFactorRepository(this.factors),
      signIns: signInRepository(this.signIns),
      devices: deviceRepository(this.devices),
      externalAccounts: externalAccountRepository(this.externalAccounts),
      passkeys: passkeyRepository(this.passkeys, this.challenges),
      visits: visitRepository(this.visits),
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

function userRepository(
  users: Map<Uuid, UserRow>,
  factors: ReadonlyMap<Uuid, FactorRow>,
): UserRepository {
  const read = (user: UserRow | undefined): UserRow | undefined =>
    user && { ...user, hasSecondFactor: factors.get(user.id)?.confirmedAt instanceof Date };
  const byEmail = (email: string): UserRow | undefined =>
    read([...users.values()].find((user) => user.email.toLowerCase() === email.toLowerCase()));
  return {
    findByEmail: (email) => Promise.resolve(byEmail(email) ?? null),
    findById: (id) => Promise.resolve(read(users.get(id)) ?? null),
    findByIds: (ids) =>
      Promise.resolve(
        ids.flatMap((id) => {
          const user = read(users.get(id));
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
        hasSecondFactor: false,
        wantsTips: true,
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
    setPreferences: (id, { locale, tips }, now) => {
      update(users, id, (user) => ({ ...user, locale, wantsTips: tips, updatedAt: now }));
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
          .filter(
            (row) =>
              row.userId === userId && row.pendingUntil === null && isSessionActive(row, now),
          )
          .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
          .slice(0, limit),
      ),
    touch: (id, now) => {
      update(sessions, id, (row) => ({ ...row, lastSeenAt: now }));
      return Promise.resolve();
    },
    confirm: (id, now, secondFactor) => {
      update(sessions, id, (row) => ({
        ...row,
        authenticatedAt: now,
        mfaAt: secondFactor ? now : row.mfaAt,
      }));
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
    revokeVisit: (visitId, now) => {
      for (const row of sessions.values()) {
        if (row.support?.visitId === visitId && row.revokedAt === null) {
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

function secondFactorRepository(factors: Map<Uuid, FactorRow>): SecondFactorRepository {
  return {
    find: (userId) => Promise.resolve(factors.get(userId) ?? null),
    enroll: (factor) => {
      if (factors.get(factor.userId)?.confirmedAt instanceof Date) return Promise.resolve(false);
      factors.set(factor.userId, {
        ...factor,
        confirmedAt: null,
        lastStep: null,
        codes: new Map(),
      });
      return Promise.resolve(true);
    },
    confirm: (userId, createdAt, step, now) => {
      const row = factors.get(userId);
      if (row?.confirmedAt !== null || row.createdAt.getTime() !== createdAt.getTime()) {
        return Promise.resolve(false);
      }
      factors.set(userId, { ...row, confirmedAt: now, lastStep: step });
      return Promise.resolve(true);
    },
    useStep: (userId, step) => {
      const row = factors.get(userId);
      if (row === undefined || (row.lastStep ?? -1) >= step) return Promise.resolve(false);
      factors.set(userId, { ...row, lastStep: step });
      return Promise.resolve(true);
    },
    remove: (userId) => Promise.resolve(factors.delete(userId)),
    replaceRecoveryCodes: (userId, codes) => {
      update(factors, userId, (row) => ({
        ...row,
        codes: new Map(codes.map(({ hash }) => [hash, false])),
      }));
      return Promise.resolve();
    },
    useRecoveryCode: (userId, hash) => {
      const codes = factors.get(userId)?.codes;
      if (codes?.get(hash) !== false) return Promise.resolve(false);
      codes.set(hash, true);
      return Promise.resolve(true);
    },
    recoveryCodesLeft: (userId) =>
      Promise.resolve(
        [...(factors.get(userId)?.codes.values() ?? [])].filter((used) => !used).length,
      ),
  };
}

function signInRepository(signIns: SignInRecord[]): SignInRepository {
  return {
    record: (signIn) => {
      signIns.push(signIn);
      return Promise.resolve();
    },
    find: (id) => Promise.resolve(signIns.find((row) => row.id === id) ?? null),
    listSince: (userId, since, limit) =>
      Promise.resolve(
        signIns
          .filter((row) => row.userId === userId && row.occurredAt >= since)
          .toReversed()
          .slice(0, limit),
      ),
    deleteBefore: (cutoff) => {
      const kept = signIns.filter((row) => row.occurredAt >= cutoff);
      const deleted = signIns.length - kept.length;
      signIns.splice(0, signIns.length, ...kept);
      return Promise.resolve(deleted);
    },
  };
}

function deviceRepository(devices: Map<string, Date>): DeviceRepository {
  const key = (userId: Uuid, tokenHash: string): string => `${userId}:${tokenHash}`;
  return {
    touch: (userId, tokenHash, now) => {
      if (!devices.has(key(userId, tokenHash))) return Promise.resolve(false);
      devices.set(key(userId, tokenHash), now);
      return Promise.resolve(true);
    },
    remember: ({ userId, tokenHash, now }) => {
      devices.set(key(userId, tokenHash), now);
      return Promise.resolve();
    },
    count: (userId) =>
      Promise.resolve([...devices.keys()].filter((each) => each.startsWith(userId)).length),
    forgetSeenBefore: (cutoff) => {
      const old = [...devices].filter(([, seen]) => seen < cutoff);
      for (const [each] of old) devices.delete(each);
      return Promise.resolve(old.length);
    },
  };
}

function passkeyRepository(
  passkeys: Map<Uuid, StoredPasskey>,
  challenges: Map<string, Challenge>,
): PasskeyRepository {
  const of = (userId: Uuid) => [...passkeys.values()].filter((row) => row.userId === userId);
  const byCredential = (id: string) =>
    [...passkeys.values()].find((row) => row.credentialId === id) ?? null;
  return {
    listFor: (userId) => Promise.resolve(of(userId)),
    find: (credentialId) => Promise.resolve(byCredential(credentialId)),
    add: (passkey) => {
      if (byCredential(passkey.credentialId) !== null) return Promise.resolve(false);
      passkeys.set(passkey.id, passkey);
      return Promise.resolve(true);
    },
    use: (id, used, now) => {
      const row = passkeys.get(id);
      if (row === undefined || (used.counter > 0 && row.counter >= used.counter)) {
        return Promise.resolve(false);
      }
      passkeys.set(id, { ...row, ...used, lastUsedAt: now });
      return Promise.resolve(true);
    },
    remove: (userId, id) =>
      Promise.resolve(passkeys.get(id)?.userId === userId && passkeys.delete(id)),
    removeAll: (userId) =>
      Promise.resolve(of(userId).filter(({ id }) => passkeys.delete(id)).length),
    keepChallenge: (challenge) => {
      challenges.set(challenge.hash, challenge);
      return Promise.resolve();
    },
    takeChallenge: ({ hash, purpose, userId, now }) => {
      const kept = challenges.get(hash);
      if (kept?.purpose !== purpose || kept.userId !== userId || kept.expiresAt <= now) {
        return Promise.resolve(false);
      }
      return Promise.resolve(challenges.delete(hash));
    },
    deleteChallengesBefore: (cutoff) => {
      const old = [...challenges.values()].filter(({ expiresAt }) => expiresAt < cutoff);
      for (const { hash } of old) challenges.delete(hash);
      return Promise.resolve(old.length);
    },
  };
}

function externalAccountRepository(
  accounts: Map<Uuid, ExternalAccount>,
): ExternalAccountRepository {
  return {
    find: (issuer, subject) =>
      Promise.resolve(
        [...accounts.values()].find((row) => row.issuer === issuer && row.subject === subject) ??
          null,
      ),
    link: (account) => {
      accounts.set(account.id, account);
      return Promise.resolve();
    },
    listFor: (userId) =>
      Promise.resolve([...accounts.values()].filter((row) => row.userId === userId)),
    remove: (userId, id) =>
      Promise.resolve(accounts.get(id)?.userId === userId && accounts.delete(id)),
  };
}

function visitRepository(visits: Map<Uuid, VisitRow>): SupportVisitRepository {
  return {
    insert: (visit) => {
      visits.set(visit.id, visit);
      return Promise.resolve();
    },
    find: (id) => Promise.resolve(visits.get(id) ?? null),
    findByCode: (codeHash) =>
      Promise.resolve([...visits.values()].find((row) => row.codeHash === codeHash) ?? null),
    useCode: (id, now) => {
      const row = visits.get(id);
      if (row?.codeUsedAt !== null || row.endedAt !== null) {
        return Promise.resolve(false);
      }
      visits.set(id, { ...row, codeUsedAt: now });
      return Promise.resolve(true);
    },
    end: (id, now) => {
      const row = visits.get(id);
      if (row?.endedAt !== null) return Promise.resolve(false);
      visits.set(id, { ...row, endedAt: now });
      return Promise.resolve(true);
    },
  };
}

type MerchantEntry = Parameters<MerchantLog['record']>[0];

/** The ports and the recordings tests inspect. */
export interface IdentityTestbed {
  readonly deps: IdentityDependencies;
  readonly store: InMemoryIdentityStore;
  readonly clock: ManualClock;
  readonly limiter: InProcessAttemptLimiter;
  /** Account emails the use cases asked for. */
  readonly emailRequests: { kind: AccountEmailKind; userId: Uuid; signInId?: Uuid }[];
  readonly sentEmails: AccountEmail[];
  /** What the store's own audit log says of visits. */
  readonly merchantEntries: (MerchantEntry & { readonly storeId: Uuid })[];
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

export function identityTestbed(
  start = '2026-11-22T10:00:00.000Z',
  external: ExternalIdentityProvider | null = null,
  staffExternal: ExternalIdentityProvider | null = null,
): IdentityTestbed {
  const clock = manualClock(start);
  const store = new InMemoryIdentityStore();
  const limiter = new InProcessAttemptLimiter(clock);
  const emailRequests: { kind: AccountEmailKind; userId: Uuid; signInId?: Uuid }[] = [];
  const sentEmails: AccountEmail[] = [];
  const merchantEntries: (MerchantEntry & { readonly storeId: Uuid })[] = [];
  let openStore: Uuid | null = null;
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
    admits: (email) => Promise.resolve(!email.startsWith('uninvited')),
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
      request: (kind, userId, signInId) => {
        emailRequests.push({ kind, userId, ...(signInId === undefined ? {} : { signInId }) });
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
      security: () => 'https://admin.test/account/security',
    },
    sleep: (milliseconds) => {
      delays.push(milliseconds);
      return Promise.resolve();
    },
    locales: ['en'],
    staffExternal,
    merchantLog: {
      inStore: async (storeId, work) => {
        openStore = storeId;
        try {
          return await work();
        } finally {
          openStore = null;
        }
      },
      record: (entry) => {
        if (openStore === null) throw new Error('No store is open');
        merchantEntries.push({ ...entry, storeId: openStore });
        return Promise.resolve();
      },
    },
    ceremonies: new WebAuthnCeremonies(ADMIN_URL, 'StoreBuilder'),
    vault: {
      seal: (plaintext, context) =>
        Promise.resolve({ ciphertext: Buffer.from(`${context}|${plaintext}`), keyId: 'test' }),
      open: ({ ciphertext }, context) =>
        Promise.resolve(ciphertext.toString().slice(context.length + 1)),
    },
    external,
    productName: 'StoreBuilder',
  };
  return {
    deps,
    store,
    clock,
    limiter,
    emailRequests,
    sentEmails,
    merchantEntries,
    delays,
    verifications,
    announcedAccounts: store.announced,
  };
}
