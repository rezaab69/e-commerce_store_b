// Payment sessions (commerce flows §5; PAY-005): starting a payment, asking its provider about it,
// capturing and cancelling it. Checkout calls these (P4-WP7), and the worker does for payments
// whose shopper never returned.
//
// Each operation runs in three steps: a unit of work that takes the session's lease, the call to the
// provider with no transaction open, and a unit that records the answer. The lease serializes the
// work on one payment across every process; it lapses, so a crash in between blocks nothing for
// long. The provider's answer moves the session only forward (domain/session.ts).
import {
  type AppError,
  appError,
  encodeTypeId,
  err,
  ID_PREFIXES,
  invariant,
  type Money,
  moneyEquals,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import {
  canMove,
  isOpen,
  ledgerEntryOf,
  nextCheckAfter,
  type SessionStatus,
} from '../domain/session.ts';
import type { PaymentEventKind, PaymentSession, SessionDependencies } from './ports.ts';
import type {
  PaymentProvider,
  ProviderAccount,
  ProviderFailure,
  ProviderPayment,
  ProviderPaymentRef,
} from './provider.ts';

/** How long a shopper has to pay. */
export const SESSION_LIFETIME_MS = 30 * 60_000;

/** Longer than any call to a provider with its timeout. */
const LEASE_MS = 60_000;

/** When to look again at a payment somebody else is working on. */
const BUSY_RETRY_MS = 5_000;

export interface PaymentRequest {
  readonly cartId: Uuid;
  readonly methodId: Uuid;
  readonly amount: Money;
  /** One per attempt of the shopper: the same key returns the same session. */
  readonly idempotencyKey: string;
  readonly description: string;
  /** Where the provider sends the shopper back to, for the session's public identifier. */
  readonly returnUrlOf: (sessionId: string) => string;
}

const NOT_FOUND = notFoundError('Payment session');
const METHOD_NOT_FOUND = notFoundError('Payment method');

const BUSY = appError('conflict', 'This payment is being processed. Try again in a moment.', {
  meta: { reason: 'payment_busy' },
});

const KEY_REUSED = appError(
  'idempotency_conflict',
  'This idempotency key belongs to another payment.',
);

const UNAVAILABLE = appError(
  'provider_unavailable',
  'The payment provider does not answer. Try again, or use another payment method.',
);

function failedError(code: string): AppError {
  return appError('payment_failed', 'The payment did not go through.', {
    meta: { providerCode: code },
  });
}

const EVENTS: Readonly<Partial<Record<SessionStatus, PaymentEventKind>>> = Object.freeze({
  authorized: 'authorized',
  captured: 'captured',
  failed: 'failed',
});

type Call = (
  provider: PaymentProvider,
  account: ProviderAccount,
  payment: ProviderPaymentRef,
) => Promise<Result<ProviderPayment, ProviderFailure>>;

export class PaymentSessions {
  readonly #deps: SessionDependencies;

  constructor(deps: SessionDependencies) {
    this.#deps = deps;
  }

  get(context: StoreContext, id: Uuid): Promise<PaymentSession | null> {
    return this.#deps.units.run(context, () => this.#deps.sessions().find(id));
  }

  /**
   * Starts a payment with a gateway and returns its session, which says where the shopper pays.
   * After `provider_unavailable`, the same key continues the same session.
   */
  async start(
    context: StoreContext,
    request: PaymentRequest,
  ): Promise<Result<PaymentSession, AppError>> {
    this.#assertNoUnit();
    const opened = await this.#open(context, request);
    if (!opened.ok) return opened;
    const { session } = opened.value;
    if (!opened.value.leased) return ok(session);
    const publicId = encodeTypeId(ID_PREFIXES.paymentSession, session.id);
    const answer = await this.#ask(context, session, (provider, account) =>
      provider.create(account, {
        amount: session.amount,
        reference: publicId,
        description: request.description,
        returnUrl: request.returnUrlOf(publicId),
        idempotencyKey: session.idempotencyKey,
      }),
    );
    return this.#settle(context, session.id, async () => {
      if (!answer.ok) {
        if (answer.error.kind === 'unavailable') return err(UNAVAILABLE);
        await this.#move(session.id, 'failed', { errorCode: answer.error.code });
        return err(failedError(answer.error.code));
      }
      const { ref, redirectUrl, status, errorCode } = answer.value;
      const moved = await this.#move(session.id, status, {
        errorCode,
        providerRef: ref,
        redirectUrl,
      });
      await this.#deps.work.check(moved.id, nextCheckAfter(moved, this.#deps.clock.now()));
      return ok(moved);
    });
  }

  /**
   * Asks the provider and records its answer; a payment past its time that nobody paid expires.
   * Neither the shopper's word nor a notification's is enough (commerce flows §4.1).
   */
  async sync(context: StoreContext, id: Uuid): Promise<Result<PaymentSession, AppError>> {
    return this.#operate(
      context,
      id,
      (status) => isOpen(status) || status === 'authorized',
      (provider, account, payment) => provider.retrieve(account, payment),
    );
  }

  /** Takes the money of an authorized payment. Captured already: the same answer again. */
  async capture(context: StoreContext, id: Uuid): Promise<Result<PaymentSession, AppError>> {
    const result = await this.#operate(
      context,
      id,
      (status) => status === 'authorized',
      (provider, account, payment) => provider.capture(account, payment),
    );
    if (!result.ok || result.value.status === 'captured') return result;
    const { status, errorCode } = result.value;
    return isOpen(status)
      ? err(appError('conflict', 'The payment is not authorized yet.'))
      : err(failedError(errorCode ?? status));
  }

  /** Gives a payment up: the cart was edited, or the order cannot be made. */
  async cancel(context: StoreContext, id: Uuid): Promise<Result<PaymentSession, AppError>> {
    const result = await this.#operate(
      context,
      id,
      (status) => isOpen(status) || status === 'authorized',
      (provider, account, payment) => provider.cancel(account, payment),
      'canceled',
    );
    return result.ok && result.value.status === 'captured'
      ? err(appError('conflict', 'The payment is captured: refund it instead.'))
      : result;
  }

  /**
   * Asks about a payment the shopper left. `again` is when to ask next, in milliseconds; `null` once
   * there is an outcome.
   */
  async check(
    context: StoreContext,
    id: Uuid,
  ): Promise<Result<{ readonly again: number | null }, AppError>> {
    const result = await this.sync(context, id);
    if (!result.ok) return result.error === BUSY ? ok({ again: BUSY_RETRY_MS }) : result;
    const session = result.value;
    return ok({
      again: isOpen(session.status) ? nextCheckAfter(session, this.#deps.clock.now()) : null,
    });
  }

  /** Sessions long past their end without an outcome, for the nightly sweep; in an open unit. */
  overdue(limit: number): Promise<readonly Uuid[]> {
    const before = new Date(this.#deps.clock.now().getTime() - SESSION_LIFETIME_MS);
    return this.#deps.sessions().overdue(before, limit);
  }

  /** The session of the request, new or of an earlier try, and whether this call is to create it. */
  #open(
    context: StoreContext,
    request: PaymentRequest,
  ): Promise<Result<{ readonly session: PaymentSession; readonly leased: boolean }, AppError>> {
    const { cartId, methodId, amount, idempotencyKey } = request;
    return this.#deps.units.run(context, async () => {
      const sessions = this.#deps.sessions();
      const now = this.#deps.clock.now();
      const until = new Date(now.getTime() + LEASE_MS);
      let existing = await sessions.findByKey(idempotencyKey);
      if (existing === null) {
        const method = await this.#deps.methods().find(methodId);
        const provider = method === null ? undefined : this.#deps.providers.get(method.provider);
        if (method?.enabled !== true || provider === undefined) return err(METHOD_NOT_FOUND);
        const { currencies } = provider;
        if (currencies !== null && !currencies.includes(amount.currency)) {
          return err(METHOD_NOT_FOUND);
        }
        const session: PaymentSession = {
          id: this.#deps.ids.next(),
          cartId,
          methodId,
          provider: provider.name,
          mode: method.mode,
          providerRef: null,
          status: 'pending',
          amount,
          idempotencyKey,
          redirectUrl: null,
          errorCode: null,
          expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS),
          createdAt: now,
          updatedAt: now,
        };
        if (await sessions.insert(session, until)) return ok({ session, leased: true });
        existing = await sessions.findByKey(idempotencyKey);
        invariant(existing !== null, 'A taken idempotency key has a session');
      }
      const same =
        existing.cartId === cartId &&
        existing.methodId === methodId &&
        moneyEquals(existing.amount, amount);
      if (!same) return err(KEY_REUSED);
      if (existing.status !== 'pending') return ok({ session: existing, leased: false });
      // The provider never answered the earlier try.
      const leased = await sessions.lease(existing.id, now, until);
      if (leased === null) return err(BUSY);
      // The earlier try may have ended between the two reads: its payment is the one.
      if (leased.status !== 'pending') {
        await sessions.release(leased.id);
        return ok({ session: leased, leased: false });
      }
      return ok({ session: leased, leased: true });
    });
  }

  /**
   * One call to the provider about a session whose status `acts` accepts; any other is returned as
   * it is. A session the provider never heard of moves to `unheard`, or expires in time.
   */
  async #operate(
    context: StoreContext,
    id: Uuid,
    acts: (status: SessionStatus) => boolean,
    call: Call,
    unheard?: SessionStatus,
  ): Promise<Result<PaymentSession, AppError>> {
    this.#assertNoUnit();
    const leased = await this.#deps.units.run(context, async () => {
      const sessions = this.#deps.sessions();
      const session = await sessions.find(id);
      if (session === null) return err(NOT_FOUND);
      if (!acts(session.status)) return ok({ session, held: false });
      const now = this.#deps.clock.now();
      const taken = await sessions.lease(id, now, new Date(now.getTime() + LEASE_MS));
      if (taken === null) return err(BUSY);
      if (acts(taken.status) && taken.providerRef !== null) {
        return ok({ session: taken, held: true });
      }
      const to = unheard ?? (this.#isOver(taken) ? 'expired' : taken.status);
      const settled = acts(taken.status) ? await this.#move(id, to) : taken;
      await sessions.release(id);
      return ok({ session: settled, held: false });
    });
    if (!leased.ok) return leased;
    const { session, held: isHeld } = leased.value;
    if (!isHeld) return ok(session);
    invariant(session.providerRef !== null, 'A held session has its provider reference');
    const payment = { ref: session.providerRef, amount: session.amount };
    const answer = await this.#ask(context, session, (provider, account) =>
      call(provider, account, payment),
    );
    return this.#settle(context, id, async () => {
      if (!answer.ok && answer.error.kind === 'unavailable') return err(UNAVAILABLE);
      const code = answer.ok ? answer.value.errorCode : answer.error.code;
      // A refusal tells nothing about the payment: the session stays, but for one that is over.
      const reported = answer.ok ? answer.value.status : session.status;
      const to = isOpen(reported) && this.#isOver(session) ? 'expired' : reported;
      const moved = await this.#move(id, to, { errorCode: code });
      return answer.ok ? ok(moved) : err(failedError(answer.error.code));
    });
  }

  /** Opens the credentials and calls the provider, with no transaction open. */
  async #ask<T>(
    context: StoreContext,
    session: PaymentSession,
    call: (provider: PaymentProvider, account: ProviderAccount) => Promise<T>,
  ): Promise<T> {
    try {
      const provider = this.#deps.providers.get(session.provider);
      invariant(provider !== undefined, `No adapter for ${session.provider}`);
      const sealed = await this.#deps.units.run(context, () =>
        this.#deps.methods().credentials(session.methodId),
      );
      invariant(sealed !== null, 'A gateway has credentials');
      const credentials = await this.#deps.vault.open(context.storeId, session.methodId, sealed);
      return await call(provider, { mode: session.mode, credentials });
    } catch (error) {
      await this.#settle(context, session.id, () => Promise.resolve());
      throw error;
    }
  }

  /** Records an answer and ends the lease, in one unit: nobody acts on the session in between. */
  #settle<T>(context: StoreContext, id: Uuid, record: () => Promise<T>): Promise<T> {
    return this.#deps.units.run(context, async () => {
      const result = await record();
      await this.#deps.sessions().release(id);
      return result;
    });
  }

  /** Moves a session, in the open unit, with its transaction and event; or leaves it. */
  async #move(
    id: Uuid,
    to: SessionStatus,
    facts: Partial<Pick<PaymentSession, 'errorCode' | 'providerRef' | 'redirectUrl'>> = {},
  ): Promise<PaymentSession> {
    const sessions = this.#deps.sessions();
    const current = await sessions.lock(id);
    invariant(current !== null, 'A payment session is never deleted');
    if (!canMove(current.status, to)) return current;
    const now = this.#deps.clock.now();
    const session: PaymentSession = { ...current, ...facts, status: to, updatedAt: now };
    await sessions.save(session);
    const entry = ledgerEntryOf(current.status, to);
    // Refused before the provider made a payment: there is nothing at the provider to record.
    if (entry !== null && session.providerRef !== null) {
      await this.#deps.ledger().record({
        ...entry,
        id: this.#deps.ids.next(),
        sessionId: id,
        amount: session.amount,
        provider: session.provider,
        providerRef: session.providerRef,
        errorCode: entry.status === 'failure' ? session.errorCode : null,
        processedAt: now,
      });
    }
    const event = EVENTS[to];
    if (event !== undefined) await this.#deps.events.record(event, session, now);
    return session;
  }

  #isOver({ expiresAt }: PaymentSession): boolean {
    return expiresAt.getTime() <= this.#deps.clock.now().getTime();
  }

  #assertNoUnit(): void {
    invariant(!this.#deps.units.isOpen(), 'A provider is never called inside a unit of work');
  }
}
