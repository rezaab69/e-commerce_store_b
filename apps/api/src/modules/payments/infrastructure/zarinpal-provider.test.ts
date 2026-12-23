import { money } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { outcomeOf } from '../application/provider.ts';
import { describeProviderConformance } from '../test-support/provider-conformance.ts';
import { ZarinpalStub } from '../test-support/zarinpal-stub.ts';
import { ZarinpalProvider } from './zarinpal-provider.ts';

const merchantId = '1344b5d4-0048-11e8-94db-005056a205be';
const account = { mode: 'test' as const, credentials: { merchantId } };
const unknownRef = `S${'0'.repeat(31)}zzzz`;
const amount = money(2_500_000, 'IRR');

it('reads from the shopper’s return only that they did not pay', () => {
  const provider = new ZarinpalProvider();
  expect(provider.gaveUp(new URLSearchParams('Authority=S1&Status=NOK'))).toBe(true);
  expect(provider.gaveUp(new URLSearchParams('Authority=S1&Status=OK'))).toBe(false);
});

it('sends test payments to a stand-in, and live ones never', async () => {
  const called: string[] = [];
  const stub = new ZarinpalStub();
  const provider = new ZarinpalProvider((url, init) => {
    called.push(new URL(url).host);
    return stub.fetch(url, init);
  }, 'http://127.0.0.1:4010');
  for (const mode of ['test', 'live'] as const) {
    await provider.create({ ...account, mode }, payment);
  }
  expect(called).toEqual(['127.0.0.1:4010', 'payment.zarinpal.com']);
});

const offline = new ZarinpalProvider(() => Promise.reject(new TypeError('fetch failed')));

describeProviderConformance('Zarinpal, as its sandbox answered', () => {
  const stub = new ZarinpalStub();
  return {
    provider: new ZarinpalProvider(stub.fetch),
    account,
    stranger: {
      mode: 'test',
      credentials: { merchantId: '2344b5d4-0048-11e8-94db-005056a205be' },
    },
    amount,
    otherAmount: money(2_400_000, 'IRR'),
    unknownRef,
    offline,
    pay: (ref, outcome) => {
      stub.pay(ref, outcome);
      return Promise.resolve();
    },
  };
});

const payment = {
  amount,
  reference: 'ps_1',
  description: 'x'.repeat(600),
  returnUrl: 'https://shop.example/return?session=ps_1',
  idempotencyKey: 'key-1',
};

/** The provider with one answer to everything. */
function answering(status: number, body: string): ZarinpalProvider {
  return new ZarinpalProvider(() => Promise.resolve(new Response(body, { status })));
}

describe('Zarinpal', () => {
  it('asks for whole rials, and keeps the capture to itself', async () => {
    const stub = new ZarinpalStub();
    const created = await new ZarinpalProvider(stub.fetch).create(account, payment);

    expect(stub.requests).toEqual([
      {
        url: 'https://sandbox.zarinpal.com/pg/v4/payment/request.json',
        body: {
          merchant_id: merchantId,
          amount: 25_000,
          currency: 'IRR',
          callback_url: payment.returnUrl,
          description: 'x'.repeat(500),
          metadata: { order_id: 'ps_1', auto_verify: false },
        },
      },
    ]);
    expect(created.ok && created.value.redirectUrl).toBe(
      `https://sandbox.zarinpal.com/pg/StartPay/${created.ok ? created.value.ref : ''}`,
    );
  });

  it('sends live payments to the live address', async () => {
    const stub = new ZarinpalStub();
    await new ZarinpalProvider(stub.fetch).create({ ...account, mode: 'live' }, payment);

    expect(stub.requests[0]?.url).toBe('https://payment.zarinpal.com/pg/v4/payment/request.json');
  });

  it('refuses a fraction of a rial without asking', async () => {
    const stub = new ZarinpalStub();
    const provider = new ZarinpalProvider(stub.fetch);
    const fraction = money(2_500_050, 'IRR');

    expect(await provider.create(account, { ...payment, amount: fraction })).toMatchObject({
      error: { code: 'unsupported_amount' },
    });
    expect(await provider.capture(account, { ref: unknownRef, amount: fraction })).toMatchObject({
      error: { code: 'unsupported_amount' },
    });
    expect(stub.requests).toEqual([]);
  });

  it('drops the card details of an answer', async () => {
    const stub = new ZarinpalStub();
    const provider = new ZarinpalProvider(stub.fetch);
    const created = await provider.create(account, payment);
    const ref = created.ok ? created.value.ref : '';
    stub.pay(ref, 'approved');

    expect(await provider.capture(account, { ref, amount })).toEqual({
      ok: true,
      value: { ref, status: 'captured', redirectUrl: null, errorCode: null },
    });
  });

  it.each([
    ['a server error', 502, '<html>', 'unavailable', 'http_502'],
    ['a rate limit', 429, '{}', 'unavailable', 'http_429'],
    ['a page instead of JSON', 200, '<html>', 'unavailable', 'SyntaxError'],
    ['an unknown form', 200, '{"data":{"status":"NEW"}}', 'unavailable', 'unexpected_answer'],
    ['too long an answer', 200, 'x'.repeat(70_000), 'unavailable', 'answer_too_large'],
    ['an inactive terminal', 401, '{"errors":{"code":-11}}', 'refused', '-11'],
    [
      'the other form of refusal',
      422,
      '{"message":"Invalid authority","errors":{"authority":["Invalid authority.","-54"]}}',
      'refused',
      'invalid_request',
    ],
  ])('tells %s apart', async (_name, status, body, kind, code) => {
    expect(await answering(status, body).retrieve(account, { ref: unknownRef, amount })).toEqual({
      ok: false,
      error: { kind, code },
    });
  });

  it('does not take one account’s too many attempts for its own absence', async () => {
    const answer = await answering(401, '{"errors":{"code":-12}}').retrieve(account, {
      ref: unknownRef,
      amount,
    });

    expect(answer).toEqual({
      ok: false,
      error: { kind: 'unavailable', code: '-12', isThrottled: true },
    });
    expect(outcomeOf(answer)).toBe('throttled');
  });

  it('refuses an authority that is not one, rather than send the shopper to it', async () => {
    const provider = answering(200, '{"data":{"code":100,"authority":"../../evil"},"errors":[]}');

    expect(await provider.create(account, payment)).toMatchObject({
      error: { kind: 'unavailable' },
    });
  });

  it('says a payment failed when the bank does, also while capturing', async () => {
    const provider = new ZarinpalProvider((url) =>
      Promise.resolve(
        url.includes('inquiry')
          ? Response.json({ data: { status: 'FAILED', code: 100 }, errors: [] })
          : Response.json({ data: {}, errors: { code: -51 } }, { status: 401 }),
      ),
    );
    const failed = { ok: true, value: { status: 'failed', errorCode: 'failed' } };

    expect(await provider.retrieve(account, { ref: unknownRef, amount })).toMatchObject(failed);
    expect(await provider.capture(account, { ref: unknownRef, amount })).toMatchObject(failed);
  });
});
