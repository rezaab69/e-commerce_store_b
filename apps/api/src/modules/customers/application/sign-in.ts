// A shopper's sign-in with a one-time code (IDN-013; security §5.2), and the session that follows.
// Every use case runs in the caller's open unit of work of the store. A refusal is a value, never
// thrown: the caller must let the unit commit before it answers, or the attempt that was counted
// would be rolled back and the limit of five would limit nothing.
import {
  type AppError,
  appError,
  err,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { normalizeEmail, signedInState } from '../domain/customer.ts';
import {
  CODE_LIFETIME_MS,
  isCodeOpen,
  isSessionOpen,
  RETENTION_MS,
  SESSION_LIFETIME_MS,
} from '../domain/sign-in.ts';
import { happeningsOf } from '../domain/timeline.ts';
import { newCustomer } from './customers.ts';
import type { CustomerRecord, SignInDependencies } from './ports.ts';

/** One answer for a wrong, used, expired or unknown code and for a disabled account. */
const INVALID_CODE = validationError([
  {
    path: 'code',
    code: 'invalid_code',
    message: 'This code is wrong or has expired. Ask for a new one.',
  },
]);

const SIGNED_OUT = appError('unauthenticated', 'Sign in to the account to continue.');

export interface SignedIn {
  readonly token: string;
  readonly expiresAt: Date;
  readonly customer: CustomerRecord;
}

export interface IssuedCode {
  readonly email: string;
  readonly code: string;
  /** The customer's language, if known. */
  readonly locale: string | null;
}

/** Codes and sessions deleted per batch. */
export const RETENTION_BATCH = 1_000;

export class SignInUseCases {
  readonly #deps: SignInDependencies;

  constructor(deps: SignInDependencies) {
    this.#deps = deps;
  }

  /**
   * Asks for a code, whoever the email belongs to: neither the answer nor its time tells. The
   * worker decides whether to send one.
   */
  async requestCode(email: string): Promise<void> {
    const now = this.#deps.clock.now();
    const id = this.#deps.ids.next();
    await this.#deps.signIns().insertCode(
      {
        id,
        email: normalizeEmail(email),
        codeHash: null,
        attempts: 0,
        expiresAt: new Date(now.getTime() + CODE_LIFETIME_MS),
        consumedAt: null,
      },
      now,
    );
    await this.#deps.codeRequests.request(id);
  }

  /**
   * In the worker: makes the code to send; `null` when there is none to send any more, or the
   * account is disabled. A retried job makes another, which retires the one it may have sent.
   */
  async issueCode(codeId: Uuid): Promise<IssuedCode | null> {
    const now = this.#deps.clock.now();
    const request = await this.#deps.signIns().findCode(codeId);
    if (request?.consumedAt !== null || request.expiresAt <= now) return null;
    const customer = await this.#deps.customers().findByEmail(request.email);
    if (customer !== null && signedInState(customer.state) === null) return null;
    const code = this.#deps.secrets.createCode();
    await this.#deps.signIns().setCodeHash(codeId, this.#deps.secrets.hashCode(codeId, code));
    return { email: request.email, code, locale: customer?.locale ?? null };
  }

  /** Exchanges the newest code of the email for a session; the first sign-in registers. */
  async verify(
    input: { readonly email: string; readonly code: string },
    origin: { readonly ip: string | null; readonly userAgent: string | null },
  ): Promise<Result<SignedIn, AppError>> {
    const { secrets, clock, ids } = this.#deps;
    const signIns = this.#deps.signIns();
    const now = clock.now();
    const email = normalizeEmail(input.email);
    const code = await signIns.newestCode(email);
    if (code === null || !isCodeOpen(code, now)) return err(INVALID_CODE);
    if (!secrets.matchesCode(code.id, input.code, code.codeHash)) {
      await signIns.countAttempt(code.id);
      return err(INVALID_CODE);
    }
    await signIns.consumeCode(code.id, now);
    const customer = await this.#register(email, now);
    if (customer === null) return err(INVALID_CODE);
    const { token, hash } = secrets.createToken();
    const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);
    await signIns.insertSession(
      {
        id: ids.next(),
        customerId: customer.id,
        tokenHash: hash,
        expiresAt,
        revokedAt: null,
        ...origin,
      },
      now,
    );
    return ok({ token, expiresAt, customer });
  }

  /** The customer of the email, registered; `null` when they may not sign in. */
  async #register(email: string, now: Date): Promise<CustomerRecord | null> {
    const customers = this.#deps.customers();
    let known = await customers.findByEmail(email);
    if (known === null) {
      const created = newCustomer(this.#deps.ids.next(), email, 'registered', now);
      if (await customers.insert(created)) {
        await this.#deps.events.record(
          'created',
          created.id,
          'shopper',
          now,
          happeningsOf(null, created),
        );
        return created;
      }
      // Created meanwhile, by staff or an order.
      known = await customers.findByEmail(email);
    }
    if (known === null) return null;
    const state = signedInState(known.state);
    if (state === null || state === known.state) return state === null ? null : known;
    const next = { ...known, state, version: known.version + 1, updatedAt: now };
    await customers.update(next);
    await this.#deps.events.record('updated', known.id, 'shopper', now, happeningsOf(known, next));
    return next;
  }

  /** The signed-in customer; `unauthenticated` for a token of no open session of this store. */
  async authenticate(token: string): Promise<Result<CustomerRecord, AppError>> {
    const session = await this.#deps.signIns().findSession(this.#deps.secrets.hashToken(token));
    if (session === null || !isSessionOpen(session, this.#deps.clock.now())) return err(SIGNED_OUT);
    const customer = await this.#deps.customers().find(session.customerId, { lock: false });
    return customer?.state === 'registered' ? ok(customer) : err(SIGNED_OUT);
  }

  async signOut(token: string): Promise<void> {
    await this.#deps
      .signIns()
      .revokeSession(this.#deps.secrets.hashToken(token), this.#deps.clock.now());
  }

  /** One batch of the nightly deletion: codes and sessions a day past their end. */
  deleteEnded(): Promise<number> {
    const before = new Date(this.#deps.clock.now().getTime() - RETENTION_MS);
    return this.#deps.signIns().deleteEnded(before, RETENTION_BATCH);
  }
}
