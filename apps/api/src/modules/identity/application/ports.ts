// What the identity use cases need from the outside world (engineering standards §4.1). The
// adapters are in infrastructure/; unit tests use the fakes of test-support/.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { AttemptRule } from '../domain/abuse.ts';
import type { EmailedTokenKind, SessionState } from '../domain/sessions.ts';

type UserStatus = 'active' | 'disabled';

export interface User {
  readonly id: Uuid;
  readonly email: string;
  readonly name: string;
  readonly locale: string;
  readonly status: UserStatus;
  /** PHC string (domain/credentials.ts). */
  readonly passwordHash: string;
  readonly emailVerifiedAt: Date | null;
}

interface NewUser {
  readonly id: Uuid;
  readonly email: string;
  readonly name: string;
  readonly locale: string;
  readonly passwordHash: string;
  readonly now: Date;
}

export interface StoredSession extends SessionState {
  readonly id: Uuid;
  readonly userId: Uuid;
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export interface StoredEmailedToken {
  readonly id: Uuid;
  readonly userId: Uuid;
  readonly kind: EmailedTokenKind;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
}

export interface UserRepository {
  findByEmail(email: string): Promise<User | null>;
  findById(id: Uuid): Promise<User | null>;
  findByIds(ids: readonly Uuid[]): Promise<readonly User[]>;
  /** Creates the user unless the email has an account: either way, that account's identifier. */
  insertIfAbsent(user: NewUser): Promise<{ readonly id: Uuid; readonly created: boolean }>;
  setPasswordHash(id: Uuid, passwordHash: string, now: Date): Promise<void>;
  /** Sets `email_verified_at` unless it is set already. */
  markEmailVerified(id: Uuid, now: Date): Promise<void>;
  recordSignIn(id: Uuid, now: Date): Promise<void>;
}

export interface SessionRepository {
  insert(session: StoredSession & { readonly tokenHash: string }): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<StoredSession | null>;
  /** The user's active sessions, most recently used first. */
  listActive(userId: Uuid, now: Date, limit: number): Promise<readonly StoredSession[]>;
  touch(id: Uuid, now: Date): Promise<void>;
  /** Revokes the user's session `id` if it is active; false when there is none such. */
  revoke(userId: Uuid, id: Uuid, now: Date): Promise<boolean>;
  revokeAll(userId: Uuid, now: Date, except?: Uuid): Promise<void>;
  /** Deletes every session that ended (revoked, idle or expired) before `cutoff`; how many. */
  deleteEndedBefore(cutoff: Date): Promise<number>;
}

export interface EmailedTokenRepository {
  insert(
    token: StoredEmailedToken & { readonly tokenHash: string; readonly createdAt: Date },
  ): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<StoredEmailedToken | null>;
  /** Marks the token used unless it already is; false when another request used it first. */
  consume(id: Uuid, now: Date): Promise<boolean>;
  /** Marks every unused token of the kind used, so that only the newest link works. */
  retireUnused(userId: Uuid, kind: EmailedTokenKind, now: Date): Promise<void>;
  /** Deletes every token used or expired before `cutoff`; how many. */
  deleteSpentBefore(cutoff: Date): Promise<number>;
}

/** An account that sign-up has just created. */
export interface CreatedAccount {
  readonly userId: Uuid;
  readonly email: string;
  readonly name: string;
  readonly now: Date;
}

/**
 * An entry of the audit log for an account (security §12), recorded in the transaction of its
 * change. The request's address and user agent are added to it; never the password or a token.
 */
export interface IdentityAuditEntry {
  readonly action:
    | 'user.signed_in'
    | 'user.sign_in_failed'
    | 'user.signed_out'
    | 'user.password_reset'
    | 'session.revoked'
    | 'user.other_sessions_revoked';
  /** The user who acted; null when nobody proved who they are, as in a failed sign-in. */
  readonly actorId: Uuid | null;
  readonly resourceType: 'user' | 'session';
  /** Null for a failed sign-in to an address without an account. */
  readonly resourceId: Uuid | null;
  readonly summary?: Readonly<Record<string, string>>;
  readonly occurredAt: Date;
}

export interface IdentityRepositories {
  readonly users: UserRepository;
  readonly sessions: SessionRepository;
  readonly tokens: EmailedTokenRepository;
  readonly audit: {
    record(entry: IdentityAuditEntry): Promise<void>;
  };
  /**
   * Lets other modules act on a new account in the same transaction, such as creating its
   * organization (TEN-001); a failure rolls the sign-up back.
   */
  announceAccountCreated(account: CreatedAccount): Promise<void>;
}

/** Runs `work` in one database transaction; never hold it across a network call. */
export interface IdentityStore {
  transaction<T>(work: (repositories: IdentityRepositories) => Promise<T>): Promise<T>;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  /**
   * Whether `password` matches `stored`. Without a stored hash it does the same work against a
   * decoy and answers false, so the time taken does not reveal whether an account exists.
   */
  verify(stored: string | null, password: string): Promise<boolean>;
  needsRehash(stored: string): boolean;
}

/** `BreachedPasswordChecker` of system architecture §13. */
export interface BreachedPasswordChecker {
  isBreached(password: string): Promise<boolean>;
}

/** `BotChallenge` of system architecture §13: whether the challenge response is valid. */
export interface BotChallenge {
  verify(response: string | undefined, ip: string): Promise<boolean>;
}

type AuthAction =
  | 'sign_up'
  | 'sign_in'
  | 'verify_email'
  | 'resend_verification'
  | 'forgot_password'
  | 'reset_password';

/** What attempts are counted for: an action from one IP, or on one account (its email). */
export interface AttemptSubject {
  readonly action: AuthAction;
  readonly scope: 'ip' | 'account';
  readonly value: string;
}

export interface AttemptVerdict {
  readonly allowed: boolean;
  /** When the next attempt is allowed; 0 when this one was. */
  readonly retryAfterSeconds: number;
}

export interface AttemptLimiter {
  /** Counts an attempt against the rule's window. */
  hit(subject: AttemptSubject, rule: AttemptRule): Promise<AttemptVerdict>;
  failures(subject: AttemptSubject): Promise<number>;
  recordFailure(subject: AttemptSubject, memorySeconds: number): Promise<void>;
  clearFailures(subject: AttemptSubject): Promise<void>;
}

/** Opaque 256-bit tokens for sessions and emailed links; only their hash is stored. */
interface SecretTokens {
  create(): { readonly token: string; readonly hash: string };
  hash(token: string): string;
}

export type AccountEmailKind = 'verify_email' | 'account_exists' | 'password_reset';

/** Asks the worker to send an account email; the request carries identifiers only. */
export interface AccountEmailRequests {
  request(kind: AccountEmailKind, userId: Uuid): Promise<void>;
}

export interface AccountEmail {
  readonly kind: AccountEmailKind;
  readonly to: string;
  readonly name: string;
  readonly locale: string;
  readonly link: string;
}

export interface AccountEmailSender {
  send(email: AccountEmail): Promise<void>;
}

/** The admin pages an account email links to. */
export interface AccountLinks {
  verifyEmail(token: string): string;
  resetPassword(token: string): string;
  signIn(): string;
}

type Sleep = (milliseconds: number) => Promise<void>;

/** Everything a use case may need; each takes the part it uses. */
export interface IdentityDependencies {
  readonly store: IdentityStore;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly hasher: PasswordHasher;
  readonly breached: BreachedPasswordChecker;
  readonly bot: BotChallenge;
  readonly limiter: AttemptLimiter;
  readonly tokens: SecretTokens;
  readonly emailRequests: AccountEmailRequests;
  readonly emailSender: AccountEmailSender;
  readonly links: AccountLinks;
  readonly sleep: Sleep;
  /** The locales emails are written in, the source locale first. */
  readonly locales: readonly [string, ...string[]];
}
