// Zibal (ADR-024; https://help.zibal.ir/IPG/API/, read 2026-12-25): like Zarinpal, the shopper pays
// on the bank's page and comes back, and the money is taken only by `verify`. What shapes this
// adapter:
//
// - Payments are made in its "lazy" mode, the one in which money that nobody verifies goes back to
//   the shopper by itself, 20 minutes after they paid. It has no call to give a payment up:
//   `cancel` says that this platform will not take the money, and the clock does the rest.
// - `verify` takes no amount, so the amount is compared with the inquiry's before it.
// - Refunds need another service of Zibal's, with a banking contract and a token of its own that no
//   test account has. The merchant gives money back in Zibal's panel and records it (P4.9.3).
// - Test payments are made at the same address under one merchant ID that everybody shares. It works
//   in test mode alone, and no other does there: a test payment never makes a real order.
//
// It takes whole rials. The card number in its answers is never read (security §8).
import { PAYMENT_GATEWAY_CURRENCIES, ZIBAL_TEST_MERCHANT, ZibalCredentials } from '@sb/contracts';
import { err, ok, type Result } from '@sb/core';
import { wholeUnitsOf } from '@sb/pricing';
import { z } from 'zod';

import type {
  NewProviderPayment,
  PaymentProvider,
  ProviderAccount,
  ProviderCredentials,
  ProviderDispute,
  ProviderFailure,
  ProviderPayment,
  ProviderPaymentRef,
} from '../application/provider.ts';
import type { PaymentMode } from '../domain/method.ts';
import { type FetchLike, postJson, refused, unavailable } from './provider-http.ts';

const HOST = 'https://gateway.zibal.ir';
const DESCRIPTION_MAX_LENGTH = 255;

const DONE = 100;
/** Verified before: the answer to a retry whose first answer was lost. */
const VERIFIED_BEFORE = 201;
/** Not paid, or given back. */
const NOT_PAID = 202;
/** Another request about this payment is being worked on. */
const BUSY = -1;

/** Its payments are numbers; one becomes part of the address the shopper is sent to. */
const TrackId = z.int().positive();
const REF = /^[1-9]\d{0,15}$/;

const Answered = z.object({ result: z.int() });
const Created = z.object({ result: z.literal(DONE), trackId: TrackId });
const Inquired = z.object({
  result: z.literal(DONE),
  status: z.int(),
  amount: z.int(),
  verifiedAt: z.string().nullish(),
});

type Endpoint = '/request/lazy' | '/verify' | '/v1/inquiry';

export class ZibalProvider implements PaymentProvider {
  readonly name = 'zibal';
  readonly currencies = PAYMENT_GATEWAY_CURRENCIES.zibal;
  readonly capabilities = Object.freeze({
    flow: 'redirect',
    wallets: false,
    manualCapture: false,
    holdHours: null,
    cancels: false,
    listsHeld: false,
    refunds: 'none',
    refundWindowMinutes: null,
    notifications: false,
    disputes: false,
  } as const);
  readonly #fetch: FetchLike;
  readonly #testHost: string;

  /** `testUrl` is the stand-in of `pnpm test-bank`, on a developer's machine. */
  constructor(fetchLike: FetchLike = fetch, testUrl: string | null = null) {
    this.#fetch = fetchLike;
    this.#testHost = testUrl === null ? HOST : new URL(testUrl).origin;
  }

  identifierOf(credentials: ProviderCredentials): string {
    return ZibalCredentials.parse(credentials).merchantId;
  }

  accepts(mode: PaymentMode, credentials: ProviderCredentials): boolean {
    const parsed = ZibalCredentials.safeParse(credentials);
    return parsed.success && (parsed.data.merchantId === ZIBAL_TEST_MERCHANT) === (mode === 'test');
  }

  /** It knows no idempotency keys: a payment made twice is one nobody is sent to pay. */
  async create(
    account: ProviderAccount,
    { amount, description, returnUrl, reference }: NewProviderPayment,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    const rials = amount.currency === 'IRR' ? wholeUnitsOf(amount) : null;
    if (rials === null) return refused('unsupported_amount');
    const answer = await this.#call(account, '/request/lazy', Created, {
      amount: rials,
      callbackUrl: returnUrl,
      description: description.slice(0, DESCRIPTION_MAX_LENGTH),
      orderId: reference,
    });
    if (!answer.ok) return answer;
    return ok(this.#payment(account, String(answer.value.trackId), 'requires_action'));
  }

  async retrieve(
    account: ProviderAccount,
    { ref }: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    const answer = await this.#inquire(account, ref);
    return answer.ok ? ok(answer.value.payment) : answer;
  }

  async capture(
    account: ProviderAccount,
    { ref, amount }: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    const rials = amount.currency === 'IRR' ? wholeUnitsOf(amount) : null;
    if (rials === null) return refused('unsupported_amount');
    const known = await this.#inquire(account, ref);
    if (!known.ok) return known;
    if (known.value.rials !== rials) return refused('amount_mismatch');
    if (known.value.payment.status !== 'authorized') {
      return known.value.payment.status === 'requires_action'
        ? refused(String(NOT_PAID))
        : ok(known.value.payment);
    }
    const answer = await this.#call(account, '/verify', Answered, { trackId: Number(ref) });
    if (!answer.ok) return answer;
    const { result } = answer.value;
    if (result === DONE || result === VERIFIED_BEFORE) {
      return ok(this.#payment(account, ref, 'captured'));
    }
    // It went back in between.
    return result === NOT_PAID ? this.retrieve(account, { ref, amount }) : failureOf(result);
  }

  /** Whether the money was taken; if not, nobody will, and paid money goes back by itself. */
  async cancel(
    account: ProviderAccount,
    { ref }: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    const known = await this.#inquire(account, ref);
    if (!known.ok) return known;
    return ok(
      known.value.payment.status === 'captured'
        ? known.value.payment
        : this.#payment(account, ref, 'canceled'),
    );
  }

  /** `refunds: 'none'`: nobody asks, and whoever does is refused, with nothing sent. */
  refund(): Promise<Result<never, ProviderFailure>> {
    return Promise.resolve(refused('refunds_not_offered'));
  }

  /** It lists payments only in the service that needs a token; what is held goes back by itself. */
  held(): Promise<Result<readonly string[], ProviderFailure>> {
    return Promise.resolve(ok([]));
  }

  /** Disputes are between the shopper's bank and the merchant: staff record them (PAY-010). */
  disputes(): Promise<Result<readonly ProviderDispute[], ProviderFailure>> {
    return Promise.resolve(ok([]));
  }

  gaveUp(returned: URLSearchParams): boolean {
    return returned.get('success') === '0';
  }

  /** It sends none that says who sent it. */
  parseNotification(): null {
    return null;
  }

  async #inquire(
    account: ProviderAccount,
    ref: string,
  ): Promise<
    Result<{ readonly payment: ProviderPayment; readonly rials: number }, ProviderFailure>
  > {
    if (!REF.test(ref) || !Number.isSafeInteger(Number(ref))) return refused('invalid_reference');
    const answer = await this.#call(account, '/v1/inquiry', Inquired, { trackId: Number(ref) });
    if (!answer.ok) return answer;
    const { amount, status, verifiedAt } = answer.value;
    const state = stateOf(status, typeof verifiedAt === 'string');
    const errorCode = state === 'failed' ? String(status) : null;
    return ok({ payment: { ...this.#payment(account, ref, state), errorCode }, rials: amount });
  }

  #hostOf({ mode }: ProviderAccount): string {
    return mode === 'test' ? this.#testHost : HOST;
  }

  #payment(
    account: ProviderAccount,
    ref: string,
    status: ProviderPayment['status'],
  ): ProviderPayment {
    return {
      ref,
      status,
      redirectUrl: status === 'requires_action' ? `${this.#hostOf(account)}/start/${ref}` : null,
      errorCode: null,
    };
  }

  async #call<T extends z.ZodType>(
    account: ProviderAccount,
    endpoint: Endpoint,
    schema: T,
    body: Readonly<Record<string, unknown>>,
  ): Promise<Result<z.output<T>, ProviderFailure>> {
    if (!this.accepts(account.mode, account.credentials)) return refused('invalid_credentials');
    const merchant = this.identifierOf(account.credentials);
    const answer = await postJson(this.#fetch, `${this.#hostOf(account)}${endpoint}`, {
      ...body,
      merchant,
    });
    if (!answer.ok) return answer;
    const parsed = schema.safeParse(answer.value);
    if (parsed.success) return ok(parsed.data);
    const failure = Answered.safeParse(answer.value);
    return failure.success && failure.data.result !== DONE
      ? failureOf(failure.data.result)
      : unavailable('unexpected_answer');
  }
}

function failureOf(result: number): Result<never, ProviderFailure> {
  return result === BUSY
    ? err({ kind: 'unavailable', code: String(result), isThrottled: true })
    : refused(String(result));
}

/** Its table of statuses; every other code is a reason why the bank did not take the payment. */
function stateOf(status: number, wasVerified: boolean): ProviderPayment['status'] {
  switch (status) {
    case -1:
      return 'requires_action';
    case 1:
      return 'captured';
    case 2:
      return 'authorized';
    // Given back, or about to be: by the merchant after it was taken, or because nobody took it.
    case 15:
    case 16:
    case 18:
      return wasVerified ? 'captured' : 'canceled';
    default:
      return 'failed';
  }
}
