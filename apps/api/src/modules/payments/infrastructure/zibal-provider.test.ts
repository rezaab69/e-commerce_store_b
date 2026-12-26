import { ZIBAL_TEST_MERCHANT } from '@sb/contracts';
import { money } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { outcomeOf } from '../application/provider.ts';
import { describeProviderConformance } from '../test-support/provider-conformance.ts';
import { ZibalStub } from '../test-support/zibal-stub.ts';
import { ZibalProvider } from './zibal-provider.ts';

const account = { mode: 'live' as const, credentials: { merchantId: '5b86d252f92ea1048015ae35' } };
const testAccount = { mode: 'test' as const, credentials: { merchantId: ZIBAL_TEST_MERCHANT } };
const amount = money(2_500_000, 'IRR');
const ref = '5003850799';
const payment = {
  amount,
  reference: 'ps_1',
  description: 'x'.repeat(600),
  returnUrl: 'https://shop.example/checkout/return?session=ps_1',
  idempotencyKey: 'key-1',
};

describeProviderConformance('Zibal, as its test account answered', () => {
  const stub = new ZibalStub();
  return {
    provider: new ZibalProvider(stub.fetch),
    account,
    stranger: { mode: 'live', credentials: { merchantId: '6b86d252f92ea1048015ae35' } },
    amount,
    otherAmount: money(2_400_000, 'IRR'),
    unknownRef: '999',
    offline: new ZibalProvider(() => Promise.reject(new TypeError('fetch failed'))),
    pay: (trackId, outcome) => {
      stub.pay(trackId, outcome);
      return Promise.resolve();
    },
  };
});

/** The provider with one answer to everything. */
const answering = (status: number, body: string) =>
  new ZibalProvider(() => Promise.resolve(new Response(body, { status })));

describe('Zibal', () => {
  it('asks for whole rials, in the mode whose unverified money goes back by itself', async () => {
    const stub = new ZibalStub();
    const created = await new ZibalProvider(stub.fetch).create(account, payment);

    expect(stub.requests).toEqual([
      {
        url: 'https://gateway.zibal.ir/request/lazy',
        body: {
          merchant: account.credentials.merchantId,
          amount: 25_000,
          callbackUrl: payment.returnUrl,
          description: 'x'.repeat(255),
          orderId: 'ps_1',
        },
      },
    ]);
    expect(created.ok && created.value.redirectUrl).toBe(
      `https://gateway.zibal.ir/start/${created.ok ? created.value.ref : ''}`,
    );
  });

  it('knows a test account from a live one, so that no test payment makes a real order', async () => {
    const stub = new ZibalStub();
    const provider = new ZibalProvider(stub.fetch);

    expect(provider.accepts('test', testAccount.credentials)).toBe(true);
    expect(provider.accepts('live', account.credentials)).toBe(true);
    expect(provider.accepts('live', { merchantId: '../verify' })).toBe(false);
    for (const wrong of [
      { ...account, mode: 'test' as const },
      { ...testAccount, mode: 'live' as const },
    ]) {
      expect(await provider.create(wrong, payment)).toMatchObject({
        error: { kind: 'refused', code: 'invalid_credentials' },
      });
    }
    expect(stub.requests).toEqual([]);
  });

  it('sends test payments to a stand-in, and live ones never', async () => {
    const called: string[] = [];
    const stub = new ZibalStub();
    const provider = new ZibalProvider((url, init) => {
      called.push(new URL(url).host);
      return stub.fetch(url, init);
    }, 'http://127.0.0.1:4010');
    await provider.create(testAccount, payment);
    await provider.create(account, payment);
    expect(called).toEqual(['127.0.0.1:4010', 'gateway.zibal.ir']);
  });

  it('refuses a fraction of a rial, and a reference that is no number, without asking', async () => {
    const stub = new ZibalStub();
    const provider = new ZibalProvider(stub.fetch);
    const fraction = money(2_500_050, 'IRR');

    for (const answer of [
      await provider.create(account, { ...payment, amount: fraction }),
      await provider.capture(account, { ref, amount: fraction }),
      await provider.retrieve(account, { ref: '12/../3', amount }),
      await provider.cancel(account, { ref: '9999999999999999', amount }),
    ]) {
      expect(answer).toMatchObject({ ok: false, error: { kind: 'refused' } });
    }
    expect(stub.requests).toEqual([]);
  });

  it('never verifies a payment of another amount', async () => {
    const stub = new ZibalStub();
    const provider = new ZibalProvider(stub.fetch);
    const created = await provider.create(account, payment);
    const trackId = created.ok ? created.value.ref : '';
    stub.pay(trackId, 'approved');

    expect(
      await provider.capture(account, { ref: trackId, amount: money(2_400_000, 'IRR') }),
    ).toMatchObject({ error: { kind: 'refused', code: 'amount_mismatch' } });
    expect(stub.requests.some(({ url }) => url.endsWith('/verify'))).toBe(false);
  });

  it('says so when the money went back before anybody took it', async () => {
    const stub = new ZibalStub();
    const provider = new ZibalProvider(stub.fetch);
    const created = await provider.create(account, payment);
    const trackId = created.ok ? created.value.ref : '';
    stub.pay(trackId, 'approved');
    stub.expire(trackId);

    expect(await provider.capture(account, { ref: trackId, amount })).toMatchObject({
      ok: true,
      value: { status: 'canceled' },
    });
  });

  it('drops the card number of an answer', async () => {
    const stub = new ZibalStub();
    const provider = new ZibalProvider(stub.fetch);
    const created = await provider.create(account, payment);
    const trackId = created.ok ? created.value.ref : '';
    stub.pay(trackId, 'approved');

    expect(await provider.capture(account, { ref: trackId, amount })).toEqual({
      ok: true,
      value: { ref: trackId, status: 'captured', redirectUrl: null, errorCode: null },
    });
  });

  it.each([
    [-1, null, 'requires_action'],
    [-2, null, 'failed'],
    [1, 'x', 'captured'],
    [2, null, 'authorized'],
    [3, null, 'failed'],
    [5, null, 'failed'],
    [15, 'x', 'captured'],
    [16, null, 'canceled'],
    [18, null, 'canceled'],
    [21, null, 'failed'],
  ])('reads the status %i (verified: %s) as %s', async (status, verifiedAt, expected) => {
    const body = JSON.stringify({ result: 100, status, amount: 25_000, verifiedAt });
    expect(await answering(200, body).retrieve(account, { ref, amount })).toMatchObject({
      ok: true,
      value: { status: expected, errorCode: expected === 'failed' ? String(status) : null },
    });
  });

  it.each([
    ['a server error', 502, '<html>', 'unavailable', 'http_502'],
    ['a page instead of JSON', 200, '<html>', 'unavailable', 'SyntaxError'],
    ['an unknown form', 200, '{"result":100}', 'unavailable', 'unexpected_answer'],
    ['too long an answer', 200, 'x'.repeat(70_000), 'unavailable', 'answer_too_large'],
    ['an inactive gateway', 400, '{"result":103}', 'refused', '103'],
    ['an address that is not registered', 200, '{"result":115}', 'refused', '115'],
  ])('tells %s apart', async (_name, status, body, kind, code) => {
    expect(await answering(status, body).retrieve(account, { ref, amount })).toEqual({
      ok: false,
      error: { kind, code },
    });
  });

  it('does not take a payment it is still working on for its own absence', async () => {
    const provider = new ZibalProvider((url) =>
      Promise.resolve(
        Response.json(
          url.endsWith('/verify')
            ? { result: -1 }
            : { result: 100, status: 2, amount: 25_000, verifiedAt: null },
        ),
      ),
    );
    expect(outcomeOf(await provider.capture(account, { ref, amount }))).toBe('throttled');
  });

  it('reads from the shopper’s return only that they did not pay', () => {
    const provider = new ZibalProvider();
    expect(provider.gaveUp(new URLSearchParams('success=0&status=3&trackId=1'))).toBe(true);
    expect(provider.gaveUp(new URLSearchParams('success=1&status=2&trackId=1'))).toBe(false);
  });
});
