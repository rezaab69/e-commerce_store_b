// The payments of an order, for the orders module, in its open unit of work: what the ledger holds,
// what can be given back, and the money staff received or gave back outside the platform (commerce
// flows §4.2, §8). What a provider gives back goes through `PaymentSessions.refund`.
import type { CurrencyCode, Money, Uuid } from '@sb/core';
import { sumMoney } from '@sb/pricing';

import { closedAtOf, type DisputeStatus } from '../domain/dispute.ts';
import type {
  OrderTransactionRecord,
  PaymentDispute,
  SessionDependencies,
  TransactionRecord,
} from './ports.ts';
import type { ProviderRisk } from './provider.ts';

type Dependencies = Pick<
  SessionDependencies,
  'clock' | 'disputes' | 'ids' | 'ledger' | 'providers' | 'sessions'
>;

/** What is known of an order's payment beside its money (PAY-010). */
export interface PaymentSignals {
  /** What its provider thinks of it; `null` when it says nothing. */
  readonly risk: ProviderRisk | null;
  /** The oldest first. */
  readonly disputes: readonly PaymentDispute[];
}

/** What an order received, and what its provider can give back of it now. */
export interface PaymentStanding {
  readonly captured: Money;
  /** `whole`: only all of it at once. */
  readonly refunds: 'any' | 'whole' | 'none';
  /** Why the provider gives nothing back. */
  readonly reason: 'manual_payment' | 'not_offered' | 'window_closed' | 'already_refunded' | null;
  /** The payment to give back from; `null` for one staff recorded. */
  readonly sessionId: Uuid | null;
}

/** A payment that waits for its money to be taken (PAY-009). */
export interface HeldPayment {
  readonly sessionId: Uuid;
  /** After that its provider gives the money back; `null` when it does not say. */
  readonly until: Date | null;
}

const isReceived = ({ kind, status }: OrderTransactionRecord): boolean =>
  status === 'success' && (kind === 'sale' || kind === 'capture');

export class OrderPayments {
  readonly #deps: Dependencies;

  constructor(deps: Dependencies) {
    this.#deps = deps;
  }

  /** The oldest first. */
  ofOrder(orderId: Uuid): Promise<readonly OrderTransactionRecord[]> {
    return this.#deps.ledger().ofOrder(orderId);
  }

  async signals(orderId: Uuid): Promise<PaymentSignals> {
    const paid = (await this.ofOrder(orderId)).findLast(
      ({ kind, sessionId, status }) =>
        sessionId !== null && status === 'success' && kind !== 'refund' && kind !== 'void',
    );
    const sessionId = paid?.sessionId ?? null;
    const session = sessionId === null ? null : await this.#deps.sessions().find(sessionId);
    return {
      risk: session?.risk ?? null,
      disputes: await this.#deps.disputes().ofOrder(orderId),
    };
  }

  /** What the bank told the merchant and no provider tells the platform. */
  async recordDispute(
    orderId: Uuid,
    provider: string,
    dispute: Pick<PaymentDispute, 'amount' | 'reason' | 'respondBy' | 'status'>,
  ): Promise<PaymentDispute> {
    const now = this.#deps.clock.now();
    const recorded: PaymentDispute = {
      ...dispute,
      id: this.#deps.ids.next(),
      orderId,
      sessionId: null,
      provider,
      providerRef: null,
      openedAt: now,
      updatedAt: now,
      closedAt: closedAtOf(dispute.status, null, now),
    };
    await this.#deps.disputes().insert(recorded);
    return recorded;
  }

  async changeDispute(
    dispute: PaymentDispute,
    changes: { readonly status: DisputeStatus; readonly respondBy: Date | null },
  ): Promise<PaymentDispute> {
    const now = this.#deps.clock.now();
    const closedAt = closedAtOf(changes.status, dispute.closedAt, now);
    const changed = { ...dispute, ...changes, closedAt, updatedAt: now };
    await this.#deps.disputes().update(changed);
    return changed;
  }

  /** The payment of an order whose money is held, or was. */
  async heldFor(orderId: Uuid): Promise<HeldPayment | null> {
    const held = (await this.ofOrder(orderId)).find(
      ({ kind, status }) => kind === 'authorization' && status === 'success',
    );
    if (held === undefined || held.sessionId === null) return null;
    const hours = this.#deps.providers.get(held.provider)?.capabilities.holdHours ?? null;
    return {
      sessionId: held.sessionId,
      until: hours === null ? null : new Date(held.processedAt.getTime() + hours * 3_600_000),
    };
  }

  /** The whole of a manual method's payment: the ledger takes it once for an order. */
  async received(orderId: Uuid, provider: string, amount: Money): Promise<void> {
    await this.#byHand({
      orderId,
      kind: 'sale',
      provider,
      amount,
      // No provider names it: the order does, which can have one of these.
      providerRef: orderId,
      parentId: null,
    });
  }

  /** Money staff gave back themselves, however it had come; its transaction. */
  async returned(orderId: Uuid, refund: { id: Uuid; amount: Money }): Promise<Uuid> {
    const payment = (await this.ofOrder(orderId)).find(isReceived);
    return this.#byHand({
      orderId,
      kind: 'refund',
      provider: payment?.provider ?? 'manual',
      amount: refund.amount,
      providerRef: refund.id,
      parentId: payment?.id ?? null,
    });
  }

  async standing(orderId: Uuid, currency: CurrencyCode): Promise<PaymentStanding> {
    const transactions = await this.ofOrder(orderId);
    const received = transactions.filter(isReceived);
    const payment = received.find(({ sessionId }) => sessionId !== null);
    const provider = payment && this.#deps.providers.get(payment.provider);
    const standing = {
      captured: sumMoney(
        currency,
        received.map(({ amount }) => amount),
      ),
      sessionId: payment?.sessionId ?? null,
    };
    if (payment === undefined || provider === undefined) {
      return { ...standing, refunds: 'none', reason: 'manual_payment' };
    }
    const { refunds, refundWindowMinutes: minutes } = provider.capabilities;
    if (refunds === 'none') return { ...standing, refunds: 'none', reason: 'not_offered' };
    const age = this.#deps.clock.now().getTime() - payment.processedAt.getTime();
    if (minutes !== null && age >= minutes * 60_000) {
      return { ...standing, refunds: 'none', reason: 'window_closed' };
    }
    if (refunds === 'partial') return { ...standing, refunds: 'any', reason: null };
    return transactions.some(({ kind, status }) => kind === 'refund' && status === 'success')
      ? { ...standing, refunds: 'none', reason: 'already_refunded' }
      : { ...standing, refunds: 'whole', reason: null };
  }

  async #byHand(
    transaction: Pick<TransactionRecord, 'provider' | 'providerRef' | 'amount'> & {
      readonly orderId: Uuid;
      readonly kind: 'sale' | 'refund';
      readonly parentId: Uuid | null;
    },
  ): Promise<Uuid> {
    const id = this.#deps.ids.next();
    await this.#deps
      .ledger()
      .recordByHand({ ...transaction, id, processedAt: this.#deps.clock.now() });
    return id;
  }
}
