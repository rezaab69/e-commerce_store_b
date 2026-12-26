// Signing in to the platform console (P7.4.1; security §13): with the staff member's own account,
// by password or single sign-on, and always with its second factor. The identity module says who
// they are; whether they are staff, and with which role, is read again at every request, so a role
// that is taken away is gone at once. An account that is not staff is answered like a wrong password.
import type { PlatformRole } from '@sb/contracts';
import {
  type AppError,
  appError,
  type Clock,
  err,
  type IdGenerator,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import {
  completeSession,
  isWorthATouch,
  pendingSession,
  sessionStateOf,
  type StaffSessionTimes,
} from '../domain/staff-session.ts';

/** How long an ended session stays in the table, for whoever looks into an incident. */
const KEPT_MS = 90 * 24 * 3_600_000;

export interface StaffSession extends StaffSessionTimes {
  readonly id: Uuid;
  readonly userId: Uuid;
}

interface NewStaffSession extends StaffSession {
  readonly tokenHash: string;
  readonly ip: string;
  readonly userAgent: string | null;
}

/** The writes of one step of signing in or out. */
export interface StaffSessionTransaction {
  insert(session: NewStaffSession): Promise<void>;
  end(id: Uuid, now: Date): Promise<void>;
  /** Forgets the sessions that were over before `before`. */
  forget(before: Date): Promise<void>;
  audit(entry: {
    readonly action: 'platform_staff.signed_in' | 'platform_staff.signed_out';
    readonly userId: Uuid;
    readonly occurredAt: Date;
  }): Promise<void>;
}

export interface StaffSessionRepository {
  find(tokenHash: string): Promise<StaffSession | null>;
  touch(id: Uuid, now: Date): Promise<void>;
  /** The role of active staff; null for everybody else. */
  roleOf(userId: Uuid): Promise<PlatformRole | null>;
  transaction<T>(work: (transaction: StaffSessionTransaction) => Promise<T>): Promise<T>;
}

/** Random tokens, and the hashes that are kept of them. */
export interface SessionTokens {
  create(): { readonly token: string; readonly hash: string };
  hash(token: string): string;
}

/** What the identity module answers about an account. */
export interface StaffAccounts<Account extends { readonly id: Uuid }> {
  /** Null unless the account is active and has a second factor. */
  find(userId: Uuid): Promise<Account | null>;
  checkCode(userId: Uuid, code: string): Promise<Result<void, AppError>>;
}

export interface Visitor {
  readonly ip: string;
  readonly userAgent: string | null;
}

export interface GrantedSession {
  readonly token: string;
  readonly expiresAt: Date;
}

export interface SignedInStaff<Account> {
  readonly account: Account;
  readonly role: PlatformRole;
  readonly expiresAt: Date;
}

const SIGNED_OUT = appError('unauthenticated', 'Sign in to the console.');

export class StaffSessions<Account extends { readonly id: Uuid }> {
  readonly #accounts: StaffAccounts<Account>;
  readonly #repository: StaffSessionRepository;
  readonly #tokens: SessionTokens;
  readonly #ids: IdGenerator;
  readonly #clock: Clock;
  readonly #refusal: AppError;

  constructor(deps: {
    readonly accounts: StaffAccounts<Account>;
    readonly repository: StaffSessionRepository;
    readonly tokens: SessionTokens;
    readonly ids: IdGenerator;
    readonly clock: Clock;
    /** What a wrong password is answered with. */
    readonly refusal: AppError;
  }) {
    this.#accounts = deps.accounts;
    this.#repository = deps.repository;
    this.#tokens = deps.tokens;
    this.#ids = deps.ids;
    this.#clock = deps.clock;
    this.#refusal = deps.refusal;
  }

  /** The first step is done: a session that takes the code and nothing else. */
  async begin(userId: Uuid, visitor: Visitor): Promise<Result<GrantedSession, AppError>> {
    if ((await this.#repository.roleOf(userId)) === null) return err(this.#refusal);
    const now = this.#clock.now();
    const secret = this.#tokens.create();
    const session = pendingSession(now);
    await this.#repository.transaction(async (tx) => {
      await tx.forget(new Date(now.getTime() - KEPT_MS));
      await tx.insert({
        ...session,
        id: this.#ids.next(),
        userId,
        tokenHash: secret.hash,
        ...visitor,
      });
    });
    return ok({ token: secret.token, expiresAt: session.expiresAt });
  }

  /** The second: a new token, so that what was seen of the first opens nothing. */
  async complete(
    token: string | undefined,
    code: string,
    visitor: Visitor,
  ): Promise<Result<GrantedSession & SignedInStaff<Account>, AppError>> {
    const found = token === undefined ? null : await this.#session(token);
    const now = this.#clock.now();
    if (found === null || sessionStateOf(found, now) !== 'pending') return err(SIGNED_OUT);
    const checked = await this.#accounts.checkCode(found.userId, code);
    if (!checked.ok) return checked;
    const staff = await this.#staff(found.userId);
    if (staff === null) return err(SIGNED_OUT);
    const secret = this.#tokens.create();
    const session = completeSession(now);
    await this.#repository.transaction(async (tx) => {
      await tx.end(found.id, now);
      await tx.insert({
        ...session,
        id: this.#ids.next(),
        userId: found.userId,
        tokenHash: secret.hash,
        ...visitor,
      });
      await tx.audit({
        action: 'platform_staff.signed_in',
        userId: found.userId,
        occurredAt: now,
      });
    });
    return ok({ ...staff, token: secret.token, expiresAt: session.expiresAt });
  }

  /** Who a request is from. */
  async resolve(token: string | undefined): Promise<Result<SignedInStaff<Account>, AppError>> {
    const found = token === undefined ? null : await this.#session(token);
    const now = this.#clock.now();
    if (found === null || sessionStateOf(found, now) !== 'open') return err(SIGNED_OUT);
    const staff = await this.#staff(found.userId);
    if (staff === null) return err(SIGNED_OUT);
    if (isWorthATouch(found, now)) await this.#repository.touch(found.id, now);
    return ok({ ...staff, expiresAt: found.expiresAt });
  }

  async signOut(token: string | undefined): Promise<void> {
    const found = token === undefined ? null : await this.#session(token);
    const now = this.#clock.now();
    if (found === null || sessionStateOf(found, now) === 'over') return;
    await this.#repository.transaction(async (tx) => {
      await tx.end(found.id, now);
      if (found.pendingUntil !== null) return;
      await tx.audit({
        action: 'platform_staff.signed_out',
        userId: found.userId,
        occurredAt: now,
      });
    });
  }

  #session(token: string): Promise<StaffSession | null> {
    return this.#repository.find(this.#tokens.hash(token));
  }

  async #staff(userId: Uuid): Promise<Omit<SignedInStaff<Account>, 'expiresAt'> | null> {
    const role = await this.#repository.roleOf(userId);
    const account = role === null ? null : await this.#accounts.find(userId);
    return role === null || account === null ? null : { account, role };
  }
}
