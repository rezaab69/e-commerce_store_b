// Zarinpal's API as its sandbox answered on 2026-12-22, for tests without the network; but
// for -53, which only the documentation of the live service has, and for the list of unverified
// payments, which the sandbox answers with the same three whoever asks (seen 2026-12-23): here it is
// the merchant's own, as documented. The sandbox itself is `pnpm test:providers`.
import { randomInt } from 'node:crypto';

import type { FetchLike } from '../infrastructure/zarinpal-provider.ts';

interface StubPayment {
  readonly merchant: string;
  readonly amount: number;
  readonly callbackUrl: string;
  status: 'IN_BANK' | 'PAID' | 'VERIFIED' | 'REVERSED';
}

const refusal = (status: number, code: number, message: string) => ({
  status,
  body: { data: {}, errors: { message, code, validations: [] } },
});

export class ZarinpalStub {
  readonly payments = new Map<string, StubPayment>();
  /** Every request, as sent. */
  readonly requests: { readonly url: string; readonly body: Record<string, unknown> }[] = [];

  /** The links of the sandbox's page: after a refusal it still says `IN_BANK`. */
  pay(authority: string, outcome: 'approved' | 'declined'): void {
    const payment = this.payments.get(authority);
    if (payment === undefined) throw new Error(`No payment ${authority}`);
    if (outcome === 'approved') payment.status = 'PAID';
  }

  readonly fetch: FetchLike = (url, init) => {
    const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as Record<
      string,
      unknown
    >;
    this.requests.push({ url, body });
    const { status, body: answer } = this.#answer(new URL(url).pathname, body);
    return Promise.resolve(Response.json(answer, { status }));
  };

  #answer(path: string, body: Record<string, unknown>): { status: number; body: unknown } {
    if (path.endsWith('/request.json')) {
      const authority = `S${String(randomInt(1e12)).padStart(35, '0')}`;
      this.payments.set(authority, {
        merchant: String(body.merchant_id),
        amount: Number(body.amount),
        callbackUrl: String(body.callback_url),
        status: 'IN_BANK',
      });
      const data = { authority, fee: 1_000, fee_type: 'Merchant', code: 100, message: 'Success' };
      return { status: 200, body: { data, errors: [] } };
    }
    if (path.endsWith('/unVerified.json')) {
      const authorities = [...this.payments]
        .filter(([, { merchant, status }]) => merchant === body.merchant_id && status === 'PAID')
        .map(([authority, { amount, callbackUrl }]) => ({
          authority,
          amount,
          callback_url: callbackUrl,
          referer: '',
          date: '2026-12-22 12:00:00',
        }));
      return {
        status: 200,
        body: { data: { authorities, code: 100, message: 'Success' }, errors: [] },
      };
    }
    const payment = this.payments.get(String(body.authority));
    if (payment === undefined) return refusal(401, -55, 'Payment not found.');
    if (path.endsWith('/verify.json')) return this.#verify(payment, body);
    if (payment.merchant !== body.merchant_id) return refusal(401, -53, 'Session is not yours.');
    if (path.endsWith('/inquiry.json')) {
      const data = { status: payment.status, code: 100, message: 'Success' };
      return { status: 200, body: { data, errors: [] } };
    }
    if (payment.status !== 'PAID' && payment.status !== 'VERIFIED') {
      return refusal(401, -61, 'Session is not in success status.');
    }
    payment.status = 'REVERSED';
    return { status: 200, body: { data: { code: 100, message: 'Reversed' }, errors: [] } };
  }

  #verify(payment: StubPayment, body: Record<string, unknown>): { status: number; body: unknown } {
    if (payment.merchant !== body.merchant_id) return refusal(401, -53, 'Session is not yours.');
    if (payment.status !== 'PAID' && payment.status !== 'VERIFIED') {
      return refusal(401, -51, 'Session is not active paid.');
    }
    if (payment.amount !== body.amount) return refusal(401, -50, 'Amounts do not match.');
    const code = payment.status === 'PAID' ? 100 : 101;
    Object.assign(payment, { status: 'VERIFIED' });
    const data = {
      code,
      message: code === 100 ? 'Paid' : 'Verified',
      card_hash: '1EBE3EBEBE35C7EC0F8D6EE4F2F859107A87822CA179BC9528767EA7B5489B69',
      card_pan: '502229******5995',
      ref_id: 201,
      fee_type: 'Merchant',
      fee: 0,
    };
    return { status: 200, body: { data, errors: [] } };
  }
}
