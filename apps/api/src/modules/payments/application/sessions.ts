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
  isEnded,
  isOpen,
  isReturned,
  ledgerEntryOf,
  nextCheckAfter,
  type SessionStatus,
} from '../domain/session.ts';
import { closedAtOf, isAsReported } from '../domain/dispute.ts';
import type {
  PaymentDispute,
  PaymentEventKind,
  PaymentSession,
  SessionDependencies,
} from './ports.ts';
import {
  outcomeOf,
  type PaymentProvider,
  type ProviderAccount,
  type ProviderDispute,
  type ProviderFailure,
  type ProviderPayment,
  type ProviderPaymentRef,
} from './provider.ts';

/** How long a shopper has to pay. */
export const SESSION_LIFETIME_MS = 30 * 60_000;

/** Longer than any call to a provider with its timeout. */
const LEASE_MS = 60_000;

/** When to look again at a payment somebody else is working on. */
const BUSY_RETRY_MS = 5_000;

export interface PaymentRequest {
  /** The identifier of the new session, for a caller that has to know it first. */
  readonly sessionId?: Uuid;
  readonly cartId: Uuid;
  readonly methodId: Uuid;
  readonly amount: Money;
  /** One per attempt of the shopper: the same key returns the same session. */
  readonly idempotencyKey: string;
  readonly description: string;
  /** Where the provider sends the shopper back to, for the session's public identifier. */
  readonly returnUrlOf: (sessionId: string) => string;
}

/** What became of a refund at the provider. */
export interface RefundOutcome {
  readonly transactionId: Uuid;
  /** The provider's reason for refusing; `null` when the money is on its way back. */
  readonly errorCode: string | null;
}

const NOT_FOUND = notFoundError('Payment session');
const METHOD_NOT_FOUND = notFoundError('Payment method');

const BUSY = appError('conflict', 'This payment is being processed. Try again in a moment.', {
  meta: { reason: 'payment_busy' },
});

const CAPTURED = appError('conflict', 'The payment is captured: refund it instead.');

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
  session: PaymentSession,
) => Promise<Result<ProviderPayment, ProviderFailure>>;

export class PaymentSessions {
  readonly #deps: SessionDependencies;

  constructor(deps: SessionDependencies) {
    this.#deps = deps;
  }

  get(context: StoreContext, id: Uuid): Promise<PaymentSession | null> {
    return this.#deps.units.run(context, () => this.#deps.sessions().find(id));
  }

  /** Whether the shopper's return says that they did not pay (`PaymentProvider.gaveUp`). */
  gaveUp(session: PaymentSession, returned: URLSearchParams): boolean {
    return this.#deps.providers.get(session.provider)?.gaveUp(returned) ?? false;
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
      const { ref, redirectUrl, status, errorCode, risk } = answer.value;
      const moved = await this.#move(session.id, status, {
        errorCode,
        providerRef: ref,
        redirectUrl,
        ...(risk === undefined ? {} : { risk }),
      });
      await this.#deps.work.check(moved.id, nextCheckAfter(moved, this.#deps.clock.now()));
      return ok(moved);
    });
  }

  /**
   * Asks the provider and records its answer; a payment past its time that nobody paid expires, and
   * is given up at the provider first, so that it cannot be paid later. Neither the shopper's word nor a notification's is enough (commerce flows §4.1).
   */
  async sync(context: StoreContext, id: Uuid): Promise<Result<PaymentSession, AppError>> {
    return this.#operate(
      context,
      id,
      (status) => isOpen(status) || status === 'authorized',
      (provider, account, payment, session) => this.#outcomeOf(provider, account, payment, session),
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
      { unheard: 'canceled' },
    );
    return result.ok && result.value.status === 'captured' ? err(CAPTURED) : result;
  }

  /** Gives the money of a payment back that no order can be made of, whether taken or only held. */
  async reverse(context: StoreContext, id: Uuid): Promise<Result<null, AppError>> {
    const canceled = await this.cancel(context, id);
    if (canceled.ok) return ok(null);
    if (canceled.error !== CAPTURED) return canceled;
    const isRefunded = await this.#deps.units.run(context, async () =>
      (await this.#deps.ledger().ofSession(id)).some(({ kind }) => kind === 'refund'),
    );
    if (isRefunded) return ok(null);
    let refundRef = '';
    const refunded = await this.#operate(
      context,
      id,
      (status) => status === 'captured',
      async (provider, account, payment) => {
        const refund = { amount: payment.amount, idempotencyKey: `reverse-${id}` };
        const answer = await provider.refund(account, payment, refund);
        if (!answer.ok) return answer;
        refundRef = answer.value.ref;
        return ok({ ref: payment.ref, status: 'captured', redirectUrl: null, errorCode: null });
      },
      {
        settled: (session) =>
          this.#deps.ledger().record({
            id: this.#deps.ids.next(),
            kind: 'refund',
            status: 'success',
            sessionId: id,
            amount: session.amount,
            provider: session.provider,
            providerRef: refundRef,
            errorCode: null,
            processedAt: this.#deps.clock.now(),
          }),
      },
    );
    return refunded.ok ? ok(null) : refunded;
  }

  /**
   * Gives back money that reached the provider after the payment had ended here: nothing waits for
   * it any more. The session stays as it ended; the ledger says what became of the money.
   */
  async returnLate(context: StoreContext, id: Uuid): Promise<Result<null, AppError>> {
    const atProvider = { isTaken: false };
    const returned = await this.#operate(
      context,
      id,
      isEnded,
      async (provider, account, payment) => {
        const answer = await provider.cancel(account, payment);
        atProvider.isTaken = answer.ok && answer.value.status === 'captured';
        return answer;
      },
      {
        settled: async (session) => {
          if (atProvider.isTaken || session.providerRef === null) return;
          await this.#deps.ledger().record({
            id: this.#deps.ids.next(),
            kind: 'void',
            status: 'success',
            sessionId: id,
            amount: session.amount,
            provider: session.provider,
            providerRef: session.providerRef,
            errorCode: null,
            processedAt: this.#deps.clock.now(),
          });
        },
      },
    );
    if (!returned.ok) return returned;
    return atProvider.isTaken ? err(CAPTURED) : ok(null);
  }

  /**
   * Has the provider give money of an order's payment back (P4.9.3). `isDue` is asked while nobody
   * else works on the payment, and `settle` records the outcome in the unit that ends the lease, so
   * a refund asked for twice moves money once. A refusal is an outcome; an error of this is none,
   * and asking again with the same refund is safe.
   */
  async refund(
    context: StoreContext,
    id: Uuid,
    refund: { readonly id: Uuid; readonly amount: Money },
    order: {
      readonly isDue: () => Promise<boolean>;
      readonly settle: (outcome: RefundOutcome) => Promise<void>;
    },
  ): Promise<Result<null, AppError>> {
    this.#assertNoUnit();
    const leased = await this.#deps.units.run(context, async () => {
      const now = this.#deps.clock.now();
      const until = new Date(now.getTime() + LEASE_MS);
      const session = await this.#deps.sessions().lease(id, now, until);
      if (session === null) return err(BUSY);
      if (await order.isDue()) return ok(session);
      await this.#deps.sessions().release(id);
      return ok(null);
    });
    if (!leased.ok) return leased;
    const session = leased.value;
    if (session === null) return ok(null);
    const { providerRef, amount } = session;
    invariant(providerRef !== null, 'A payment that is refunded was captured at its provider');
    const answer = await this.#ask(context, session, (provider, account) =>
      provider.refund(
        account,
        { ref: providerRef, amount },
        { amount: refund.amount, idempotencyKey: refund.id },
      ),
    );
    return this.#settle(context, id, async () => {
      if (!answer.ok && answer.error.kind === 'unavailable') return err(UNAVAILABLE);
      // Settled by somebody else, whose lease came after ours had lapsed: by the same answer.
      if (!(await order.isDue())) return ok(null);
      const transactionId = this.#deps.ids.next();
      const errorCode = answer.ok ? null : answer.error.code;
      await this.#deps.ledger().record({
        id: transactionId,
        kind: 'refund',
        status: answer.ok ? 'success' : 'failure',
        sessionId: id,
        amount: refund.amount,
        provider: session.provider,
        // The provider names nothing it refused.
        providerRef: answer.ok ? answer.value.ref : refund.id,
        errorCode,
        processedAt: this.#deps.clock.now(),
      });
      await order.settle({ transactionId, errorCode });
      return ok(null);
    });
  }

  /**
   * Asks the provider for the disputes of a captured payment and keeps what is new of them
   * (PAY-010). A notification is only the reason to ask.
   */
  async refreshDisputes(context: StoreContext, id: Uuid): Promise<Result<null, AppError>> {
    this.#assertNoUnit();
    const session = await this.get(context, id);
    if (session?.status !== 'captured' || session.providerRef === null) return ok(null);
    const { providerRef: ref, amount } = session;
    if (this.#deps.providers.get(session.provider)?.capabilities.disputes !== true) return ok(null);
    const answer = await this.#ask(context, session, (provider, account) =>
      provider.disputes(account, { ref, amount }),
    );
    if (!answer.ok) {
      return err(
        answer.error.kind === 'unavailable' ? UNAVAILABLE : failedError(answer.error.code),
      );
    }
    await this.#deps.units.run(context, async () => {
      // One at a time: two answers about one payment otherwise both add the same dispute.
      await this.#deps.sessions().lock(id);
      const known = await this.#deps.disputes().ofSession(id);
      const orderId = await this.#deps.ledger().orderOf(id);
      for (const reported of answer.value) {
        const before = known.find(({ providerRef }) => providerRef === reported.ref) ?? null;
        await this.#keepDispute(session, reported, before, orderId);
      }
    });
    return ok(null);
  }

  async #keepDispute(
    session: PaymentSession,
    { ref, ...reported }: ProviderDispute,
    before: PaymentDispute | null,
    orderId: Uuid | null,
  ): Promise<void> {
    if (before !== null && isAsReported(before, reported)) return;
    const now = this.#deps.clock.now();
    const dispute: PaymentDispute = {
      ...reported,
      id: before?.id ?? this.#deps.ids.next(),
      orderId: null,
      sessionId: session.id,
      provider: session.provider,
      providerRef: ref,
      updatedAt: now,
      closedAt: closedAtOf(reported.status, before?.closedAt ?? null, now),
    };
    if (before === null) await this.#deps.disputes().insert(dispute);
    else await this.#deps.disputes().update(dispute);
    await this.#deps.events.disputed(session, dispute, { orderId, isNew: before === null });
  }

  /** The order a payment paid for, or `null`; in an open unit. */
  orderOf(id: Uuid): Promise<Uuid | null> {
    return this.#deps.ledger().orderOf(id);
  }

  /**
   * Whether the money of a payment without an order went back; in an open unit, for the rest of
   * which nobody can record that it did.
   */
  async isReturned(id: Uuid): Promise<boolean> {
    await this.#deps.sessions().lock(id);
    return isReturned(await this.#deps.ledger().ofSession(id));
  }

  /** The payment belongs to an order now; in the open unit that writes the order. */
  assignOrder(id: Uuid, orderId: Uuid): Promise<void> {
    return this.#deps.ledger().assignOrder(id, orderId);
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
          id: request.sessionId ?? this.#deps.ids.next(),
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
          risk: null,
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
    {
      unheard,
      settled,
    }: {
      readonly unheard?: SessionStatus;
      /** Records more of a success, in the unit that records the answer. */
      readonly settled?: (session: PaymentSession) => Promise<void>;
    } = {},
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
      const moved = acts(taken.status) ? await this.#move(id, to) : taken;
      await sessions.release(id);
      return ok({ session: moved, held: false });
    });
    if (!leased.ok) return leased;
    const { session, held: isHeld } = leased.value;
    if (!isHeld) return ok(session);
    invariant(session.providerRef !== null, 'A held session has its provider reference');
    const payment = { ref: session.providerRef, amount: session.amount };
    const answer = await this.#ask(context, session, (provider, account) =>
      call(provider, account, payment, session),
    );
    return this.#settle(context, id, async () => {
      if (!answer.ok && answer.error.kind === 'unavailable') return err(UNAVAILABLE);
      const code = answer.ok ? answer.value.errorCode : answer.error.code;
      // A refusal tells nothing about the payment: the session stays, but for one that is over.
      const reported = answer.ok ? answer.value.status : session.status;
      const to = isOpen(reported) && this.#isOver(session) ? 'expired' : reported;
      const risk = answer.ok ? answer.value.risk : undefined;
      const moved = await this.#move(id, to, {
        errorCode: code,
        ...(risk === undefined ? {} : { risk }),
      });
      if (!answer.ok) return err(failedError(answer.error.code));
      await settled?.(moved);
      return ok(moved);
    });
  }

  async #outcomeOf(
    provider: PaymentProvider,
    account: ProviderAccount,
    payment: ProviderPaymentRef,
    session: PaymentSession,
  ): ReturnType<Call> {
    const known = await provider.retrieve(account, payment);
    if (!known.ok || !isOpen(known.value.status) || !this.#isOver(session)) return known;
    const given = await provider.cancel(account, payment);
    if (!given.ok) return given.error.kind === 'unavailable' ? given : known;
    // Paid in the last moment: that is the outcome. Given up: it expires, as what it was.
    return given.value.status === 'canceled' ? known : given;
  }

  /** Opens the credentials and calls the provider, with no transaction open. */
  async #ask<T extends Result<unknown, ProviderFailure>>(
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
      const answer = await call(provider, { mode: session.mode, credentials });
      const outcome = outcomeOf(answer);
      this.#deps.health.report(session, outcome !== 'unavailable');
      this.#deps.measures.asked(session, outcome);
      return answer;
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
    facts: Partial<Pick<PaymentSession, 'errorCode' | 'providerRef' | 'redirectUrl' | 'risk'>> = {},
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
    await this.#deps.measures.moved(session);
    return session;
  }

  #isOver({ expiresAt }: PaymentSession): boolean {
    return expiresAt.getTime() <= this.#deps.clock.now().getTime();
  }

  #assertNoUnit(): void {
    invariant(!this.#deps.units.isOpen(), 'A provider is never called inside a unit of work');
  }
}
