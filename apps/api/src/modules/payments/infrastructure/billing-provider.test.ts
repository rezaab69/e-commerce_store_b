import { money } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { ZarinpalStub } from '../test-support/zarinpal-stub.ts';
import { AccountBillingProvider } from './billing-provider.ts';
import { ZarinpalProvider } from './zarinpal-provider.ts';

const amount = money(490_000_000, 'IRR');

function setUp() {
  const bank = new ZarinpalStub();
  const provider = new AccountBillingProvider(new ZarinpalProvider(bank.fetch), {
    mode: 'test',
    credentials: { merchantId: '1344b5d4-0048-11e8-94db-005056a205be' },
  });
  const create = () =>
    provider.create({
      amount,
      description: 'SB-2027-000001 Growth',
      returnUrl: 'https://admin.example.com/stores/store_1/settings/plan?invoice=1',
      reference: 'payment-1',
    });
  return { bank, create, provider };
}

describe('the platform’s own payments through a gateway (P7.2.1)', () => {
  it('opens the bank’s page for the whole amount, and takes it once it is paid', async () => {
    const { bank, create, provider } = setUp();

    const created = await create();
    if (!created.ok) throw new Error('No page');
    const { redirectUrl, ref } = created.value;

    expect(redirectUrl).toBe(`https://sandbox.zarinpal.com/pg/StartPay/${ref}`);
    // Whole rials: the amounts have two more digits.
    expect(bank.requests[0]?.body).toMatchObject({
      amount: 4_900_000,
      metadata: { auto_verify: false },
    });
    expect(await provider.status(ref, amount)).toEqual({ ok: true, value: 'waiting' });
    bank.pay(ref, 'approved');
    expect(await provider.status(ref, amount)).toEqual({ ok: true, value: 'held' });
    expect(await provider.take(ref, amount)).toEqual({ ok: true, value: 'taken' });
    expect(await provider.take(ref, amount)).toEqual({ ok: true, value: 'taken' });
    expect(await provider.status(ref, amount)).toEqual({ ok: true, value: 'taken' });
  });

  it('says so when the bank gave the money back, and when it was never paid', async () => {
    const { bank, create, provider } = setUp();
    const created = await create();
    if (!created.ok) throw new Error('No page');
    const { ref } = created.value;

    expect(await provider.take(ref, amount)).toMatchObject({ ok: false });

    const payment = bank.payments.get(ref);
    if (payment !== undefined) payment.status = 'REVERSED';
    expect(await provider.status(ref, amount)).toEqual({ ok: true, value: 'failed' });
    expect(await provider.take(ref, amount)).toEqual({ ok: true, value: 'failed' });
  });
});
