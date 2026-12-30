// A payment provider for tests (P4.6.1): a small bank in memory that holds, captures and gives back
// payments, declines on demand, can be taken offline, and signs its notifications the way card
// providers do. Registered only where `APP_ENV` is `test`. The API and the worker of one test
// process share the bank.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { err, type Money, moneyEquals, ok, type Result } from '@sb/core';
import { sumMoney } from '@sb/pricing';
import { z } from 'zod';

import type {
  NewProviderPayment,
  PaymentProvider,
  ProviderAccount,
  ProviderCredentials,
  ProviderDispute,
  ProviderFailure,
  ProviderNotification,
  ProviderPayment,
  ProviderPaymentRef,
  ProviderRisk,
} from '../application/provider.ts';
import type { PaymentMode } from '../domain/method.ts';

const FAKE_SIGNATURE_HEADER = 'x-fake-signature';

interface BankPayment {
  readonly ref: string;
  readonly account: string;
  readonly amount: Money;
  readonly returnUrl: string;
  status: ProviderPayment['status'];
  errorCode: string | null;
  risk: ProviderRisk | null;
  readonly disputes: Map<string, ProviderDispute>;
  /** By idempotency key. */
  readonly refunds: Map<string, { readonly ref: string; readonly amount: Money }>;
}

/** Where the money is, as a real provider would know it, and the shopper's side of its page. */
export class FakeBank {
  readonly payments = new Map<string, BankPayment>();
  /** The payment each idempotency key made. */
  readonly keys = new Map<string, string>();
  /** How many calls it answered or refused. */
  calls = 0;
  /** Off: every call is `unavailable`. */
  online = true;
  /** How many of the next calls do what they are asked, but whose answers are lost on the way. */
  lostAnswers = 0;
  /** Runs before each call is answered: what else happens at that moment. */
  beforeAnswer: ((call: string) => void | Promise<void>) | null = null;

  /** The shopper pays on the provider's page, or is declined there. */
  pay(ref: string, outcome: 'approved' | 'declined' = 'approved'): void {
    const payment = this.payments.get(ref);
    if (payment?.status !== 'requires_action') throw new Error(`${ref} cannot be paid`);
    payment.status = outcome === 'approved' ? 'authorized' : 'failed';
    payment.errorCode = outcome === 'approved' ? null : 'card_declined';
  }

  /** What the bank thinks of a payment, said with every answer about it. */
  suspect(ref: string, risk: ProviderRisk): void {
    const payment = this.payments.get(ref);
    if (payment === undefined) throw new Error(`${ref} is unknown`);
    payment.risk = risk;
  }

  /** The shopper wants the money back, or the bank has gone on with it; the dispute. */
  dispute(ref: string, change: Partial<ProviderDispute> = {}): ProviderDispute {
    const payment = this.payments.get(ref);
    if (payment?.status !== 'captured') throw new Error(`${ref} has no money to dispute`);
    const disputeRef = change.ref ?? `${ref}_dispute`;
    const dispute: ProviderDispute = {
      status: 'needs_response',
      reason: 'fraudulent',
      amount: payment.amount,
      respondBy: null,
      openedAt: new Date('2026-12-29T08:00:00.000Z'),
      ...payment.disputes.get(disputeRef),
      ...change,
      ref: disputeRef,
    };
    payment.disputes.set(disputeRef, dispute);
    return dispute;
  }

  /** The bank gives a payment that was only held back, as it does after its time. */
  letGo(ref: string): void {
    const payment = this.payments.get(ref);
    if (payment?.status !== 'authorized') throw new Error(`${ref} is not held`);
    payment.status = 'canceled';
  }

  /** The notification the bank would send about a payment. */
  notification(
    credentials: ProviderCredentials,
    ref: string,
    eventId: string = randomUUID(),
  ): { readonly body: string; readonly headers: Record<string, string> } {
    const body = JSON.stringify({ id: eventId, payment: ref });
    return { body, headers: { [FAKE_SIGNATURE_HEADER]: signatureOf(credentials, body) } };
  }
}

function signatureOf(credentials: ProviderCredentials, body: string | Buffer): string {
  return createHmac('sha256', credentials.webhookSecret ?? '')
    .update(body)
    .digest('hex');
}

const Notification = z.object({ id: z.string().min(1), payment: z.string().min(1) });

const OFFLINE = err<ProviderFailure>({ kind: 'unavailable', code: 'offline' });

const refused = (code: string) => err<ProviderFailure>({ kind: 'refused', code });

export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';
  readonly currencies = null;
  readonly capabilities = Object.freeze({
    flow: 'redirect',
    wallets: false,
    manualCapture: true,
    holdHours: 7 * 24,
    cancels: true,
    listsHeld: true,
    refunds: 'partial',
    refundWindowMinutes: null,
    notifications: true,
    disputes: true,
  } as const);
  readonly bank: FakeBank;

  constructor(bank: FakeBank = new FakeBank()) {
    this.bank = bank;
  }

  identifierOf(credentials: ProviderCredentials): string {
    return credentials.apiKey ?? '';
  }

  accepts(_mode: PaymentMode, credentials: ProviderCredentials): boolean {
    return credentials.apiKey !== undefined;
  }

  async create(
    account: ProviderAccount,
    { amount, returnUrl, idempotencyKey }: NewProviderPayment,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    this.bank.calls += 1;
    if (!this.bank.online) return OFFLINE;
    const owner = this.identifierOf(account.credentials);
    if (owner === 'invalid') return refused('invalid_account');
    const key = `${owner}/${idempotencyKey}`;
    const ref = this.bank.keys.get(key) ?? `fake_${randomUUID()}`;
    if (!this.bank.payments.has(ref)) {
      this.bank.keys.set(key, ref);
      this.bank.payments.set(ref, {
        ref,
        account: owner,
        amount,
        returnUrl,
        status: 'requires_action',
        errorCode: null,
        risk: null,
        disputes: new Map(),
        refunds: new Map(),
      });
    }
    return this.#reply('create', this.#answer(ref));
  }

  retrieve(
    account: ProviderAccount,
    { ref }: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    return this.#act('retrieve', account, ref, () => null);
  }

  capture(
    account: ProviderAccount,
    { ref, amount }: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    return this.#act('capture', account, ref, (payment) => {
      if (!moneyEquals(payment.amount, amount)) return 'amount_mismatch';
      if (payment.status === 'requires_action') return 'not_paid';
      if (payment.status === 'authorized') Object.assign(payment, { status: 'captured' });
      return null;
    });
  }

  cancel(
    account: ProviderAccount,
    { ref }: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    return this.#act('cancel', account, ref, (payment) => {
      if (payment.status === 'requires_action' || payment.status === 'authorized') {
        Object.assign(payment, { status: 'canceled' });
      }
      return null;
    });
  }

  async refund(
    account: ProviderAccount,
    { ref }: ProviderPaymentRef,
    { amount, idempotencyKey }: { readonly amount: Money; readonly idempotencyKey: string },
  ): Promise<Result<{ readonly ref: string }, ProviderFailure>> {
    const refundRef = `${ref}_refund_${idempotencyKey}`;
    const result = await this.#act('refund', account, ref, (payment) => {
      if (payment.status !== 'captured') return 'not_captured';
      if (payment.refunds.has(idempotencyKey)) return null;
      const given = sumMoney(
        amount.currency,
        [...payment.refunds.values(), { amount }].map((refund) => refund.amount),
      );
      if (given.amount > payment.amount.amount) return 'already_refunded';
      payment.refunds.set(idempotencyKey, { ref: refundRef, amount });
      return null;
    });
    return result.ok ? ok({ ref: refundRef }) : result;
  }

  async held(account: ProviderAccount): Promise<Result<readonly string[], ProviderFailure>> {
    const owner = this.identifierOf(account.credentials);
    return this.#reply(
      'held',
      ok(
        [...this.bank.payments.values()]
          .filter((payment) => payment.account === owner && payment.status === 'authorized')
          .map(({ ref }) => ref),
      ),
    );
  }

  async disputes(
    account: ProviderAccount,
    { ref }: ProviderPaymentRef,
  ): Promise<Result<readonly ProviderDispute[], ProviderFailure>> {
    const known = await this.#act('disputes', account, ref, () => null);
    return known.ok ? ok([...(this.bank.payments.get(ref)?.disputes.values() ?? [])]) : known;
  }

  gaveUp(returned: URLSearchParams): boolean {
    return returned.get('outcome') === 'gave_up';
  }

  parseNotification(
    { credentials }: ProviderAccount,
    {
      headers,
      body,
    }: {
      readonly headers: Readonly<Record<string, string | string[] | undefined>>;
      readonly body: Buffer;
    },
  ): ProviderNotification | null {
    const given = Buffer.from(String(headers[FAKE_SIGNATURE_HEADER] ?? ''), 'utf8');
    const expected = Buffer.from(signatureOf(credentials, body), 'utf8');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const parsed = Notification.safeParse(JSON.parse(body.toString('utf8')));
    return parsed.success ? { eventId: parsed.data.id, ref: parsed.data.payment } : null;
  }

  /** Runs `change` on a payment of the account; it returns why it refuses, or `null`. */
  async #act(
    call: string,
    account: ProviderAccount,
    ref: string,
    change: (payment: BankPayment) => string | null,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    this.bank.calls += 1;
    if (!this.bank.online) return OFFLINE;
    const payment = this.bank.payments.get(ref);
    if (payment?.account !== this.identifierOf(account.credentials)) {
      return refused('unknown_payment');
    }
    const refusal = change(payment);
    return this.#reply(call, refusal === null ? this.#answer(ref) : refused(refusal));
  }

  /** What was asked is done; whether the platform hears of it is another matter. */
  async #reply<T>(
    call: string,
    answer: Result<T, ProviderFailure>,
  ): Promise<Result<T, ProviderFailure>> {
    if (!this.bank.online) return OFFLINE;
    await this.bank.beforeAnswer?.(call);
    if (this.bank.lostAnswers === 0) return answer;
    this.bank.lostAnswers -= 1;
    return err({ kind: 'unavailable', code: 'timeout' });
  }

  #answer(ref: string): Result<ProviderPayment, ProviderFailure> {
    const payment = this.bank.payments.get(ref);
    if (payment === undefined) return refused('unknown_payment');
    const { status, errorCode, risk } = payment;
    return ok({
      ref,
      status,
      redirectUrl: status === 'requires_action' ? `https://fake.example/pay/${ref}` : null,
      errorCode,
      ...(risk === null ? {} : { risk }),
    });
  }
}

/** The bank of the test process. */
export const fakeBank = new FakeBank();
