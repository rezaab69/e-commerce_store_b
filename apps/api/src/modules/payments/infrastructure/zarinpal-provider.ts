// Zarinpal (decision D2, ADR-021; https://www.zarinpal.com/docs/paymentGateway): the shopper pays on
// the bank's page and comes back. Two properties of its API shape this adapter.
//
// - `verify` is what takes the money. Until it is called a paid payment is only held, and goes back
//   to the shopper by itself: "paid" is our `authorized`, and `verify` our `capture`. The panel can
//   verify by itself; `auto_verify: false` keeps that decision here.
// - It sends no notification. The shopper's return says `Status=OK`, unsigned, which proves nothing:
//   the state of a payment comes from `inquiry` alone.
//
// It takes whole rials, while IRR has two minor digits in ISO 4217 and in our amounts. The masked
// card number and card hash in its answers are never read: a payment here is a reference, an
// amount and a status (security §8).
import { PAYMENT_GATEWAY_CURRENCIES, ZarinpalCredentials } from '@sb/contracts';
import { err, ok, type Result } from '@sb/core';
import { wholeUnitsOf } from '@sb/pricing';
import { z } from 'zod';

import type {
  NewProviderPayment,
  PaymentProvider,
  ProviderAccount,
  ProviderCredentials,
  ProviderFailure,
  ProviderPayment,
  ProviderPaymentRef,
} from '../application/provider.ts';

const HOSTS: { readonly live: string; readonly test: string } = Object.freeze({
  live: 'https://payment.zarinpal.com',
  test: 'https://sandbox.zarinpal.com',
});

const TIMEOUT_MS = 10_000;
/** Its answers are a few hundred bytes. */
const ANSWER_MAX_LENGTH = 65_536;
/** The list of unverified payments has up to a hundred, each with its return address. */
const LIST_MAX_LENGTH = 262_144;
const DESCRIPTION_MAX_LENGTH = 500;

/** `verify`: taken now, and taken before. */
const VERIFIED = new Set([100, 101]);
/** The payment is not paid: still open, declined, or given back. */
const NOT_PAID = -51;
/** Too many calls in a short time. */
const TOO_MANY_ATTEMPTS = -12;

/** An authority; it becomes part of the address the shopper is sent to. */
const Authority = z.string().regex(/^[AS][0-9A-Za-z]{35}$/);

const Failure = z.object({ errors: z.object({ code: z.int() }) });
const Created = z.object({ data: z.object({ code: z.literal(100), authority: Authority }) });
const Verified = z.object({ data: z.object({ code: z.int() }) });
const Inquired = z.object({
  data: z.object({ status: z.enum(['IN_BANK', 'PAID', 'VERIFIED', 'FAILED', 'REVERSED']) }),
});
/** The latest hundred. An entry of another form is no payment of ours. */
const Unverified = z.object({
  data: z.object({ authorities: z.array(z.looseObject({ authority: z.unknown() })) }),
});
const Reversed = z.object({ data: z.object({ code: z.literal(100) }) });

type Endpoint = 'request' | 'verify' | 'inquiry' | 'reverse' | 'unVerified';

const refused = (code: string) => err<ProviderFailure>({ kind: 'refused', code });
const unavailable = (code: string) => err<ProviderFailure>({ kind: 'unavailable', code });

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class ZarinpalProvider implements PaymentProvider {
  readonly name = 'zarinpal';
  readonly currencies = PAYMENT_GATEWAY_CURRENCIES.zarinpal;
  readonly capabilities = Object.freeze({
    flow: 'redirect',
    wallets: false,
    manualCapture: false,
    refunds: 'full',
    refundWindowMinutes: 30,
    notifications: false,
  } as const);
  readonly #fetch: FetchLike;
  readonly #hosts: typeof HOSTS;

  /** `sandboxUrl` is the stand-in of `pnpm test-bank`, on a developer's machine. */
  constructor(fetchLike: FetchLike = fetch, sandboxUrl: string | null = null) {
    this.#hosts = sandboxUrl === null ? HOSTS : { ...HOSTS, test: new URL(sandboxUrl).origin };
    this.#fetch = fetchLike;
  }

  identifierOf(credentials: ProviderCredentials): string {
    return ZarinpalCredentials.parse(credentials).merchantId;
  }

  /** It knows no idempotency keys: a payment made twice is one nobody is sent to pay. */
  async create(
    account: ProviderAccount,
    { amount, description, returnUrl, reference }: NewProviderPayment,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    const rials = amount.currency === 'IRR' ? wholeUnitsOf(amount) : null;
    if (rials === null) return refused('unsupported_amount');
    const answer = await this.#call(account, 'request', Created, {
      amount: rials,
      currency: 'IRR',
      callback_url: returnUrl,
      description: description.slice(0, DESCRIPTION_MAX_LENGTH),
      metadata: { order_id: reference, auto_verify: false },
    });
    if (!answer.ok) return answer;
    const { authority } = answer.value.data;
    return ok(this.#payment(account, authority, 'requires_action'));
  }

  async retrieve(
    account: ProviderAccount,
    { ref }: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    const answer = await this.#call(account, 'inquiry', Inquired, { authority: ref });
    if (!answer.ok) return answer;
    switch (answer.value.data.status) {
      // Also after the shopper gave up: they may still pay while the page is open.
      case 'IN_BANK':
        return ok(this.#payment(account, ref, 'requires_action'));
      case 'PAID':
        return ok(this.#payment(account, ref, 'authorized'));
      case 'VERIFIED':
        return ok(this.#payment(account, ref, 'captured'));
      case 'REVERSED':
        return ok(this.#payment(account, ref, 'canceled'));
      case 'FAILED':
        return ok({ ...this.#payment(account, ref, 'failed'), errorCode: 'failed' });
    }
  }

  async capture(
    account: ProviderAccount,
    payment: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    const { ref, amount } = payment;
    const rials = amount.currency === 'IRR' ? wholeUnitsOf(amount) : null;
    if (rials === null) return refused('unsupported_amount');
    const answer = await this.#call(account, 'verify', Verified, { authority: ref, amount: rials });
    if (answer.ok) {
      return VERIFIED.has(answer.value.data.code)
        ? ok(this.#payment(account, ref, 'captured'))
        : refused(String(answer.value.data.code));
    }
    // Not paid, declined or given back: the inquiry tells which.
    if (answer.error.code !== String(NOT_PAID)) return answer;
    const known = await this.retrieve(account, payment);
    return known.ok && (known.value.status === 'failed' || known.value.status === 'canceled')
      ? known
      : answer;
  }

  /**
   * A payment that is not verified is never taken, so there is nothing that must succeed here. One
   * that is paid is reversed at once, to spare the shopper the wait; where the bank refuses that,
   * the money goes back by itself.
   */
  async cancel(
    account: ProviderAccount,
    payment: ProviderPaymentRef,
  ): Promise<Result<ProviderPayment, ProviderFailure>> {
    const known = await this.retrieve(account, payment);
    if (!known.ok) return known;
    if (known.value.status === 'authorized') {
      await this.#call(account, 'reverse', Reversed, { authority: payment.ref });
    }
    return known.value.status === 'authorized' || known.value.status === 'requires_action'
      ? ok(this.#payment(account, payment.ref, 'canceled'))
      : known;
  }

  /**
   * All of it, within half an hour of the payment. It knows no keys, and refuses to reverse twice:
   * after a refusal the inquiry tells whether an earlier try had succeeded.
   */
  async refund(
    account: ProviderAccount,
    payment: ProviderPaymentRef,
    refund: { readonly amount: ProviderPaymentRef['amount'] },
  ): Promise<Result<{ readonly ref: string }, ProviderFailure>> {
    const { ref, amount } = payment;
    const whole =
      amount.currency === refund.amount.currency && amount.amount === refund.amount.amount;
    if (!whole) return refused('partial_refund');
    const answer = await this.#call(account, 'reverse', Reversed, { authority: ref });
    if (answer.ok) return ok({ ref });
    if (answer.error.kind === 'unavailable') return answer;
    const known = await this.retrieve(account, payment);
    if (!known.ok) return known.error.kind === 'unavailable' ? known : answer;
    return known.value.status === 'canceled' ? ok({ ref }) : answer;
  }

  async held(account: ProviderAccount): Promise<Result<readonly string[], ProviderFailure>> {
    const answer = await this.#call(account, 'unVerified', Unverified, {});
    if (!answer.ok) return answer;
    return ok(
      answer.value.data.authorities.flatMap(({ authority }) => {
        const parsed = Authority.safeParse(authority);
        return parsed.success ? [parsed.data] : [];
      }),
    );
  }

  /** After a refusal the inquiry goes on saying `IN_BANK`: only the shopper's return tells. */
  gaveUp(returned: URLSearchParams): boolean {
    return returned.get('Status') === 'NOK';
  }

  /** It sends none. */
  parseNotification(): null {
    return null;
  }

  #payment(
    { mode }: ProviderAccount,
    ref: string,
    status: ProviderPayment['status'],
  ): ProviderPayment {
    return {
      ref,
      status,
      redirectUrl: status === 'requires_action' ? `${this.#hosts[mode]}/pg/StartPay/${ref}` : null,
      errorCode: null,
    };
  }

  /** One call; whatever is not an answer in the documented form is `unavailable`. */
  async #call<T extends z.ZodType>(
    { mode, credentials }: ProviderAccount,
    endpoint: Endpoint,
    schema: T,
    body: Readonly<Record<string, unknown>>,
  ): Promise<Result<z.output<T>, ProviderFailure>> {
    let answer: unknown;
    try {
      const response = await this.#fetch(`${this.#hosts[mode]}/pg/v4/payment/${endpoint}.json`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ ...body, merchant_id: this.identifierOf(credentials) }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status >= 500 || response.status === 429) {
        return unavailable(`http_${String(response.status)}`);
      }
      const text = await response.text();
      const maximum = endpoint === 'unVerified' ? LIST_MAX_LENGTH : ANSWER_MAX_LENGTH;
      if (text.length > maximum) return unavailable('answer_too_large');
      answer = JSON.parse(text);
    } catch (error) {
      // The name only: a message could quote the request.
      return unavailable(error instanceof Error ? error.name : 'unknown');
    }
    const parsed = schema.safeParse(answer);
    if (parsed.success) return ok(parsed.data);
    const failure = Failure.safeParse(answer);
    if (failure.success) {
      const { code } = failure.data.errors;
      return code === TOO_MANY_ATTEMPTS
        ? err({ kind: 'unavailable', code: String(code), isThrottled: true })
        : refused(String(code));
    }
    // An identifier it does not know the form of answers in another shape.
    return z.object({ errors: z.looseObject({}) }).safeParse(answer).success
      ? refused('invalid_request')
      : unavailable('unexpected_answer');
  }
}
