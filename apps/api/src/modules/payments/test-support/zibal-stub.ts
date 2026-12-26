// Zibal's API as its test account answered on 2026-12-25, for tests without the network. The test
// account itself is `pnpm test:providers`.
import { randomInt } from 'node:crypto';

import type { FetchLike } from '../infrastructure/provider-http.ts';

interface StubPayment {
  readonly merchant: string;
  readonly amount: number;
  readonly callbackUrl: string;
  readonly orderId: string;
  /** Of its table: -1 open, 1 verified, 2 paid, 3 given up, 18 gone back. */
  status: number;
}

const reply = (body: Readonly<Record<string, unknown>>, status = 200) => ({ status, body });
const NOT_FOUND = { message: 'trackId not found', result: 203 };

export class ZibalStub {
  readonly payments = new Map<string, StubPayment>();
  /** Every request, as sent. */
  readonly requests: { readonly url: string; readonly body: Record<string, unknown> }[] = [];

  /** What the shopper does on its page, which is over after either. */
  pay(trackId: string, outcome: 'approved' | 'declined'): void {
    this.#open(trackId).status = outcome === 'approved' ? 2 : 3;
  }

  /** Twenty minutes later: money that nobody verified goes back. */
  expire(trackId: string): void {
    this.#open(trackId).status = 18;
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

  #open(trackId: string): StubPayment {
    const payment = this.payments.get(trackId);
    if (payment === undefined) throw new Error(`No payment ${trackId}`);
    return payment;
  }

  #answer(path: string, body: Record<string, unknown>): ReturnType<typeof reply> {
    if (path === '/request/lazy') {
      const amount = Number(body.amount);
      if (amount < 1_000) return reply({ message: 'amount<1000 IRR', result: 105 });
      const trackId = randomInt(1e9, 1e10);
      this.payments.set(String(trackId), {
        merchant: String(body.merchant),
        amount,
        callbackUrl: String(body.callbackUrl),
        orderId: String(body.orderId),
        status: -1,
      });
      return reply({ message: 'success', result: 100, trackId });
    }
    const payment = this.payments.get(String(body.trackId));
    const isOwn = payment?.merchant === body.merchant;
    if (path === '/v1/inquiry') {
      if (payment === undefined || !isOwn) return reply(NOT_FOUND, 400);
      const { amount, orderId, status } = payment;
      const isPaid = status === 1 || status === 2;
      return reply({
        message: 'success',
        result: 100,
        refNumber: null,
        paidAt: isPaid ? '2026-12-25T13:42:31.798000' : null,
        verifiedAt: status === 1 ? '2026-12-25T13:42:32.888000' : null,
        status,
        amount,
        orderId,
        cardNumber: isPaid ? '62741****44' : '-',
        wage: 0,
      });
    }
    if (payment === undefined || !isOwn) return reply(NOT_FOUND);
    if (payment.status === 1) return reply({ message: 'previously verifed', result: 201 });
    if (payment.status !== 2) return reply({ message: 'transaction failed', result: 202 });
    payment.status = 1;
    const { amount, orderId } = payment;
    return reply({
      message: 'success',
      result: 100,
      status: 1,
      amount,
      orderId,
      refNumber: 12_312,
      cardNumber: '62741****44',
    });
  }
}
