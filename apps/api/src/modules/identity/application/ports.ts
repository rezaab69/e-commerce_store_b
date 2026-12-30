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
  /** Whether an authenticator app is set up and confirmed. */
  readonly hasSecondFactor: boolean;
  /** Whether emails may help them along with a new store (P7.9.2). */
  readonly wantsTips: boolean;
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
  /** The last time the person proved who they are; null for sessions from before it was kept. */
  readonly authenticatedAt: Date | null;
  /** When the second factor was given. */
  readonly mfaAt: Date | null;
  /** Set while the password was right and the code is awaited: such a session opens nothing. */
  readonly pendingUntil: Date | null;
  /** Set for a visit of platform staff to a store, which the session opens and nothing else. */
  readonly support: {
    readonly visitId: Uuid;
    readonly storeId: Uuid;
    readonly elevated: boolean;
  } | null;
}

/** A visit of platform staff to a store's admin (`platform.impersonations`). */
export interface SupportVisit {
  readonly id: Uuid;
  readonly staffUserId: Uuid;
  readonly storeId: Uuid;
  readonly reason: string;
  /** May change things, not only look. */
  readonly elevated: boolean;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly codeExpiresAt: Date;
  readonly codeUsedAt: Date | null;
  readonly endedAt: Date | null;
}

export interface SupportVisitRepository {
  insert(visit: SupportVisit & { readonly codeHash: string }): Promise<void>;
  find(id: Uuid): Promise<SupportVisit | null>;
  findByCode(codeHash: string): Promise<SupportVisit | null>;
  /** False when another request used the code first. */
  useCode(id: Uuid, now: Date): Promise<boolean>;
  /** False when the visit had ended already. */
  end(id: Uuid, now: Date): Promise<boolean>;
}

/** The store's own audit log, for what the merchant is to know of a visit. */
export interface MerchantLog {
  /** Runs `work` in one transaction of the store, which the identity store's transactions join. */
  inStore<T>(storeId: Uuid, work: () => Promise<T>): Promise<T>;
  /** Inside `inStore`. */
  record(entry: {
    readonly action: 'support_access.started' | 'support_access.ended';
    readonly staffUserId: Uuid;
    readonly visitId: Uuid;
    readonly summary: Readonly<Record<string, string | boolean>>;
    readonly occurredAt: Date;
  }): Promise<void>;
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
  setPreferences(
    id: Uuid,
    preferences: { readonly locale: string; readonly tips: boolean },
    now: Date,
  ): Promise<void>;
}

export interface SessionRepository {
  insert(session: StoredSession & { readonly tokenHash: string }): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<StoredSession | null>;
  /** The user's active sessions, most recently used first. */
  listActive(userId: Uuid, now: Date, limit: number): Promise<readonly StoredSession[]>;
  touch(id: Uuid, now: Date): Promise<void>;
  /** The person proved who they are again, in this session. */
  confirm(id: Uuid, now: Date, secondFactor: boolean): Promise<void>;
  /** Revokes the user's session `id` if it is active; false when there is none such. */
  revoke(userId: Uuid, id: Uuid, now: Date): Promise<boolean>;
  revokeAll(userId: Uuid, now: Date, except?: Uuid): Promise<void>;
  /** The session of a support visit. */
  revokeVisit(visitId: Uuid, now: Date): Promise<void>;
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

/** An authenticator app, set up or waiting for its first code. */
export interface SecondFactor {
  readonly userId: Uuid;
  readonly sealed: SealedSecret;
  readonly createdAt: Date;
  readonly confirmedAt: Date | null;
  readonly lastStep: number | null;
}

export interface SecondFactorRepository {
  find(userId: Uuid): Promise<SecondFactor | null>;
  /** Starts over with a new secret; false when a confirmed one is there. */
  enroll(factor: Pick<SecondFactor, 'userId' | 'sealed' | 'createdAt'>): Promise<boolean>;
  /** False when the enrollment of `createdAt` is confirmed already, or was replaced. */
  confirm(userId: Uuid, createdAt: Date, step: number, now: Date): Promise<boolean>;
  /** Remembers the step of an accepted code; false when it, or a later one, was used already. */
  useStep(userId: Uuid, step: number): Promise<boolean>;
  /** With the recovery codes; false when there was none. */
  remove(userId: Uuid): Promise<boolean>;
  replaceRecoveryCodes(
    userId: Uuid,
    codes: readonly { readonly id: Uuid; readonly hash: string }[],
    now: Date,
  ): Promise<void>;
  /** False when there is no such unused code. */
  useRecoveryCode(userId: Uuid, hash: string, now: Date): Promise<boolean>;
  recoveryCodesLeft(userId: Uuid): Promise<number>;
}

/** A passkey as it is stored (IDN-011): the public half, which opens nothing by itself. */
export interface StoredPasskey {
  readonly id: Uuid;
  readonly userId: Uuid;
  /** As the browser names it, base64url. */
  readonly credentialId: string;
  readonly publicKey: Buffer;
  /** How often it signed, where the authenticator counts; a lower one means a copy. */
  readonly counter: number;
  readonly transports: readonly string[];
  readonly name: string;
  readonly isSynced: boolean;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
}

/** What a challenge is for; one made for another purpose does not count. */
export type PasskeyPurpose = 'create' | 'prove';

export interface PasskeyRepository {
  /** Oldest first. */
  listFor(userId: Uuid): Promise<readonly StoredPasskey[]>;
  find(credentialId: string): Promise<StoredPasskey | null>;
  /** False when the credential is stored already, for whomever. */
  add(passkey: StoredPasskey): Promise<boolean>;
  /** False when another request used it with this counter, or a higher one, meanwhile. */
  use(
    id: Uuid,
    used: { readonly counter: number; readonly isSynced: boolean },
    now: Date,
  ): Promise<boolean>;
  /** False when it is not the user's. */
  remove(userId: Uuid, id: Uuid): Promise<boolean>;
  removeAll(userId: Uuid): Promise<number>;
  keepChallenge(challenge: {
    readonly hash: string;
    readonly purpose: PasskeyPurpose;
    /** Whose passkey is made; nobody's yet at a sign-in. */
    readonly userId: Uuid | null;
    readonly expiresAt: Date;
  }): Promise<void>;
  /** Uses the challenge up; false when there is none such, or its time is over. */
  takeChallenge(challenge: {
    readonly hash: string;
    readonly purpose: PasskeyPurpose;
    readonly userId: Uuid | null;
    readonly now: Date;
  }): Promise<boolean>;
  deleteChallengesBefore(cutoff: Date): Promise<number>;
}

/** The browser's answer, whose shape the contract checked. */
export interface PasskeyAnswer {
  readonly id: string;
  readonly response: { readonly clientDataJSON: string };
}

export interface PasskeyOptions {
  readonly challenge: string;
  readonly options: Readonly<Record<string, unknown>> & { readonly challenge: string };
}

/** The WebAuthn ceremonies, for the admin's own address. */
export interface PasskeyCeremonies {
  creation(
    user: Pick<User, 'id' | 'email' | 'name'>,
    existing: readonly StoredPasskey[],
  ): Promise<PasskeyOptions>;
  /** For any passkey of this site that the browser has. */
  proof(): Promise<PasskeyOptions>;
  /** The challenge an answer was made for; null when it says none. */
  challengeOf(answer: PasskeyAnswer): string | null;
  /** Null when it does not verify. */
  created(
    answer: PasskeyAnswer,
    challenge: string,
  ): Promise<Pick<
    StoredPasskey,
    'credentialId' | 'publicKey' | 'counter' | 'transports' | 'isSynced'
  > | null>;
  proven(
    answer: PasskeyAnswer,
    challenge: string,
    passkey: StoredPasskey,
  ): Promise<Pick<StoredPasskey, 'counter' | 'isSynced'> | null>;
}

type SignInOutcome = 'succeeded' | 'wrong_password' | 'wrong_code';

export type SignInMethod = 'password' | 'app_code' | 'recovery_code' | 'external' | 'passkey';

export interface SignInRecord {
  readonly id: Uuid;
  readonly userId: Uuid;
  readonly outcome: SignInOutcome;
  readonly method: SignInMethod;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly occurredAt: Date;
}

export interface SignInRepository {
  record(signIn: SignInRecord): Promise<void>;
  find(id: Uuid): Promise<SignInRecord | null>;
  /** Newest first. */
  listSince(userId: Uuid, since: Date, limit: number): Promise<readonly SignInRecord[]>;
  deleteBefore(cutoff: Date): Promise<number>;
}

export interface DeviceRepository {
  /** Marks the browser seen now; false when the account was not used from it. */
  touch(userId: Uuid, tokenHash: string, now: Date): Promise<boolean>;
  remember(device: {
    readonly id: Uuid;
    readonly userId: Uuid;
    readonly tokenHash: string;
    readonly now: Date;
  }): Promise<void>;
  count(userId: Uuid): Promise<number>;
  forgetSeenBefore(cutoff: Date): Promise<number>;
}

/** An account at the external identity provider that opens one here. */
export interface ExternalAccount {
  readonly id: Uuid;
  readonly userId: Uuid;
  readonly issuer: string;
  readonly subject: string;
  readonly email: string;
  readonly createdAt: Date;
}

export interface ExternalAccountRepository {
  find(issuer: string, subject: string): Promise<ExternalAccount | null>;
  link(account: ExternalAccount): Promise<void>;
  listFor(userId: Uuid): Promise<readonly ExternalAccount[]>;
  /** False when it is not the user's. */
  remove(userId: Uuid, id: Uuid): Promise<boolean>;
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
    | 'user.other_sessions_revoked'
    | 'user.mfa_enabled'
    | 'user.mfa_disabled'
    | 'user.recovery_codes_replaced'
    | 'user.passkey_added'
    | 'user.passkey_removed'
    | 'user.external_account_linked'
    | 'user.external_account_removed';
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
  readonly secondFactors: SecondFactorRepository;
  readonly signIns: SignInRepository;
  readonly devices: DeviceRepository;
  readonly externalAccounts: ExternalAccountRepository;
  readonly passkeys: PasskeyRepository;
  readonly visits: SupportVisitRepository;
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
  | 'reset_password'
  | 'reauthenticate'
  | 'second_factor'
  | 'second_factor_hourly'
  | 'external_sign_in'
  | 'passkey'
  | 'passkey_challenge'
  | 'support_visit';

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

/** Seals the secrets of authenticator apps (security §8). */
interface SecretVault {
  seal(plaintext: string, context: string): Promise<SealedSecret>;
  open(sealed: SealedSecret, context: string): Promise<string>;
}

interface SealedSecret {
  readonly ciphertext: Buffer;
  readonly keyId: string;
}

/** What ties a visit to the provider to the browser that began it. */
export interface ExternalSignInRequest {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
}

/** What the provider says about the person, its signature checked. */
export interface ExternalProfile {
  readonly issuer: string;
  readonly subject: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly name: string | null;
}

/** `ExternalIdentityProvider` of system architecture §13 (IDN-010). */
export interface ExternalIdentityProvider {
  /** As the sign-in button names it. */
  readonly name: string;
  /** Where to send the browser. */
  authorizationUrl(request: ExternalSignInRequest): Promise<string>;
  /** Null when the provider does not vouch for the code. */
  redeem(
    code: string,
    request: Pick<ExternalSignInRequest, 'nonce' | 'codeVerifier'>,
  ): Promise<ExternalProfile | null>;
}

export type AccountEmailKind =
  | 'verify_email'
  | 'account_exists'
  | 'password_reset'
  | 'new_device'
  | 'mfa_enabled'
  | 'mfa_disabled'
  | 'recovery_code_used'
  | 'passkey_added'
  | 'passkey_removed';

/** Asks the worker to send an account email; the request carries identifiers only. */
export interface AccountEmailRequests {
  /** `signInId` for the emails that say where and when somebody signed in. */
  request(kind: AccountEmailKind, userId: Uuid, signInId?: Uuid): Promise<void>;
}

export interface AccountEmail {
  readonly kind: AccountEmailKind;
  readonly to: string;
  readonly name: string;
  readonly locale: string;
  readonly link: string;
  readonly signIn: SignInRecord | null;
}

export interface AccountEmailSender {
  send(email: AccountEmail): Promise<void>;
}

/** The admin pages an account email links to. */
export interface AccountLinks {
  verifyEmail(token: string): string;
  resetPassword(token: string): string;
  signIn(): string;
  security(): string;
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
  /** Whether an address may make an account, while the platform opens by steps (P7.10.2). */
  readonly admits: (email: string) => Promise<boolean>;
  readonly limiter: AttemptLimiter;
  readonly tokens: SecretTokens;
  readonly ceremonies: PasskeyCeremonies;
  readonly vault: SecretVault;
  /** Null when the platform has none. */
  readonly external: ExternalIdentityProvider | null;
  /** The same for the platform console, which it sends people back to. */
  readonly staffExternal: ExternalIdentityProvider | null;
  readonly merchantLog: MerchantLog;
  /** The name authenticator apps show for the platform. */
  readonly productName: string;
  readonly emailRequests: AccountEmailRequests;
  readonly emailSender: AccountEmailSender;
  readonly links: AccountLinks;
  readonly sleep: Sleep;
  /** The locales emails are written in, the source locale first. */
  readonly locales: readonly [string, ...string[]];
}
