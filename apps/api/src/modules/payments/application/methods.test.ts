import { describe, expect, it } from 'vitest';

import { FAKE_CREDENTIALS, testbed } from '../test-support/testbed.ts';

const merchantId = '1344b5d4-0048-11e8-94db-005056a205be';
const zarinpal = {
  provider: 'zarinpal',
  mode: 'test' as const,
  displayName: 'Online',
  enabled: true,
  credentials: { merchantId },
};
const cash = {
  provider: 'cash_on_delivery',
  mode: 'live' as const,
  displayName: 'Cash',
  enabled: true,
  instructions: 'Have the exact amount ready.',
};

describe('the merchant’s payment methods', () => {
  it('seals the credentials and shows the end of them', async () => {
    const { methods, store, stored } = testbed('IRR');
    const created = await methods.create(store, zarinpal);

    expect(created).toMatchObject({ ok: true, value: { credentialsHint: '05be', enabled: true } });
    expect(JSON.stringify(created)).not.toContain(merchantId);
    const [sealed] = [...stored.credentials.values()];
    expect(sealed?.keyId).toBe('test');
    expect(sealed?.ciphertext.includes(Buffer.from(merchantId))).toBe(false);
  });

  it('takes no real money in a development store (ADR-027)', async () => {
    const { methods, store } = testbed('IRR');
    const development = { ...store, isDevelopment: true };

    expect(await methods.create(development, { ...zarinpal, mode: 'live' })).toMatchObject({
      ok: false,
      error: { code: 'validation_error', issues: [{ path: 'mode', code: 'development_store' }] },
    });
    expect((await methods.create(development, zarinpal)).ok).toBe(true);
    expect((await methods.create(development, cash)).ok).toBe(true);
  });

  it('keeps the order in which methods were added', async () => {
    const { methods, store } = testbed('IRR');
    await methods.create(store, cash);
    await methods.create(store, zarinpal);

    expect((await methods.list()).map(({ provider, position }) => [provider, position])).toEqual([
      ['cash_on_delivery', 0],
      ['zarinpal', 1],
    ]);
  });

  it('has each provider once per mode, one of them enabled', async () => {
    const { methods, store } = testbed('IRR');
    await methods.create(store, zarinpal);
    expect(await methods.create(store, zarinpal)).toMatchObject({ error: { code: 'conflict' } });
    const live = await methods.create(store, { ...zarinpal, mode: 'live' });

    expect((await methods.list()).map(({ mode, enabled }) => [mode, enabled])).toEqual([
      ['test', false],
      ['live', true],
    ]);
    const [test] = await methods.list();
    if (test === undefined) throw new Error('No method');
    await methods.update(store, test.id, { enabled: true });
    expect((await methods.list()).map(({ enabled }) => enabled)).toEqual([true, false]);
    expect(live.ok).toBe(true);
  });

  it('offers two gateways beside each other, each with an account of its own', async () => {
    const { methods, store } = testbed('IRR');
    const zibal = { ...zarinpal, provider: 'zibal', credentials: { merchantId: 'zibal' } };
    await methods.create(store, zarinpal);
    const second = await methods.create(store, zibal);

    expect((await methods.offered('IRR')).map(({ provider }) => provider)).toEqual([
      'zarinpal',
      'zibal',
    ]);
    // Another provider's ID, or a test account for real orders.
    const refusal = { error: { issues: [{ path: 'credentials.merchantId' }] } };
    expect(await methods.create(store, { ...zibal, mode: 'live' })).toMatchObject(refusal);
    if (!second.ok) throw new Error('Not created');
    expect(
      await methods.update(store, second.value.id, { credentials: { merchantId } }),
    ).toMatchObject(refusal);
  });

  it('enables a gateway only for a store of its currency, and does not offer it otherwise', async () => {
    const { methods, store } = testbed('EUR');
    expect(await methods.create(store, zarinpal)).toMatchObject({
      error: { issues: [{ path: 'enabled', code: 'unsupported_currency' }] },
    });
    const prepared = await methods.create(store, { ...zarinpal, enabled: false });
    if (!prepared.ok) throw new Error('Not created');
    expect(await methods.update(store, prepared.value.id, { enabled: true })).toMatchObject({
      error: { issues: [{ code: 'unsupported_currency' }] },
    });
    await methods.update({ ...store, currency: 'IRR' }, prepared.value.id, { enabled: true });
    await methods.create(store, cash);

    expect((await methods.offered('EUR')).map(({ provider }) => provider)).toEqual([
      'cash_on_delivery',
    ]);
    expect(await methods.offered('IRR')).toHaveLength(2);
  });

  it('changes what is given and keeps the rest, credentials too', async () => {
    const { methods, store, stored } = testbed('IRR');
    const created = await methods.create(store, zarinpal);
    if (!created.ok) throw new Error('Not created');
    const { id } = created.value;
    const before = stored.credentials.get(id);

    expect(await methods.update(store, id, { displayName: 'Pay online' })).toMatchObject({
      value: { displayName: 'Pay online', credentialsHint: '05be', enabled: true },
    });
    expect(stored.credentials.get(id)).toBe(before);
    await methods.update(store, id, {
      credentials: { merchantId: merchantId.replace('05be', '0000') },
    });
    expect((await methods.list())[0]?.credentialsHint).toBe('0000');
    expect(stored.credentials.get(id)).not.toBe(before);
  });

  it('refuses credentials of a manual method and instructions of a gateway', async () => {
    const { methods, store, gateway } = testbed();
    const manual = await methods.create(store, cash);
    const card = await gateway();
    if (!manual.ok) throw new Error('Not created');

    expect(
      await methods.update(store, manual.value.id, { credentials: FAKE_CREDENTIALS }),
    ).toMatchObject({ error: { code: 'validation_error' } });
    expect(await methods.update(store, card.id, { instructions: 'Pay' })).toMatchObject({
      error: { code: 'validation_error' },
    });
    expect(await methods.create(store, { ...cash, credentials: FAKE_CREDENTIALS })).toMatchObject({
      error: { code: 'validation_error' },
    });
  });

  it('deletes a method nobody paid with, and keeps one that was used', async () => {
    const bed = testbed();
    const card = await bed.gateway();
    const manual = await bed.methods.create(bed.store, cash);
    if (!manual.ok) throw new Error('Not created');
    await bed.sessions.start(bed.context, bed.request(card));

    expect(await bed.methods.delete(card.id)).toMatchObject({ error: { code: 'conflict' } });
    expect((await bed.methods.delete(manual.value.id)).ok).toBe(true);
    expect(await bed.methods.get(manual.value.id)).toMatchObject({ error: { code: 'not_found' } });
    expect(await bed.methods.delete(manual.value.id)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(await bed.methods.update(bed.store, manual.value.id, {})).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

describe('whether the store takes payments, and real ones (PAY-006)', () => {
  it('needs a method that is on and takes the currency', async () => {
    const { methods, store } = testbed('IRR');
    expect([await methods.hasEnabled('IRR'), await methods.mode()]).toEqual([false, null]);

    await methods.create(store, { ...zarinpal, enabled: false });
    expect([await methods.hasEnabled('IRR'), await methods.mode()]).toEqual([false, null]);

    await methods.create(store, { ...zarinpal, mode: 'live' });
    expect([await methods.hasEnabled('IRR'), await methods.mode()]).toEqual([true, 'live']);
    expect(await methods.hasEnabled('EUR')).toBe(false);
  });

  it('is in test mode while one of its methods is', async () => {
    const { methods, store } = testbed('IRR');
    await methods.create(store, cash);
    expect([await methods.hasEnabled('EUR'), await methods.mode()]).toEqual([true, 'live']);

    await methods.create(store, zarinpal);
    expect(await methods.mode()).toBe('test');
  });
});
