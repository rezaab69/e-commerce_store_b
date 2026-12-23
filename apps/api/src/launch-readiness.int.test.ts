// P4-WP11 Verify: launch readiness follows the store's configuration as it changes, one check at a
// time, and back again; and the store's payment mode (PAY-006).
import { etagOf, POLICY_TYPES } from '@sb/contracts';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';

let harness: Harness;
let merchant: Merchant;

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('launch');
});

afterAll(async () => {
  await harness.close();
});

async function admin(
  method: string,
  suffix: string,
  body?: unknown,
  version?: unknown,
): Promise<Record<string, unknown>> {
  const reply = await harness.call(method, `/admin/v1/stores/${merchant.storeId}${suffix}`, {
    cookie: merchant.cookie,
    ...(body === undefined ? {} : { body }),
    ...(version === undefined ? {} : { headers: { 'if-match': etagOf(Number(version)) } }),
  });
  expect(reply.status, `${method} ${suffix}: ${reply.text}`).toBeLessThan(300);
  return reply.body;
}

/** What passes; and that the store is ready exactly when everything does. */
async function passing(): Promise<string[]> {
  const { isReady, checks } = await admin('GET', '/launch-readiness');
  const all = checks as { check: string; passed: boolean }[];
  expect(all.map(({ check }) => check)).toEqual(['products', 'payments', 'shipping', 'policies']);
  expect(isReady).toBe(all.every(({ passed }) => passed));
  return all.filter(({ passed }) => passed).map(({ check }) => check);
}

const paymentMode = async () => (await admin('GET', '/payments/mode')).mode;

it('reflects each change of the configuration (P4.11.3)', async () => {
  expect(await passing()).toEqual([]);
  expect(await paymentMode()).toBeNull();

  // A product counts once it is active.
  const product = await admin('POST', '/products', { title: 'Lamp', status: 'draft' });
  expect(await passing()).toEqual([]);
  await admin('PATCH', `/products/${String(product.id)}`, { status: 'active' }, product.version);
  expect(await passing()).toEqual(['products']);

  // A payment method counts while it is on.
  const cash = await admin('POST', '/payments/providers', {
    provider: 'cash_on_delivery',
    displayName: 'Cash',
    enabled: true,
  });
  expect(await passing()).toEqual(['products', 'payments']);
  expect(await paymentMode()).toBe('live');
  await admin('PATCH', `/payments/providers/${String(cash.id)}`, { enabled: false });
  expect(await passing()).toEqual(['products']);
  expect(await paymentMode()).toBeNull();
  await admin('PATCH', `/payments/providers/${String(cash.id)}`, { enabled: true });

  // The store is in Germany: shipping elsewhere is not enough, nor is a zone without a rate.
  const zone = async (countryCode: string) => {
    const created = await admin('POST', '/shipping/zones', {
      name: countryCode,
      countries: [{ countryCode, regionCodes: [] }],
    });
    return String(created.id);
  };
  const rate = (zoneId: string) =>
    admin('POST', `/shipping/zones/${zoneId}/rates`, {
      name: 'Post',
      kind: 'flat',
      price: { amount: 490 },
    });
  await rate(await zone('FR'));
  const home = await zone('DE');
  expect(await passing()).toEqual(['products', 'payments']);
  await rate(home);
  expect(await passing()).toEqual(['products', 'payments', 'shipping']);

  // Every policy has to have text.
  for (const type of POLICY_TYPES) {
    expect(await passing()).toEqual(['products', 'payments', 'shipping']);
    await admin('PUT', `/policies/${type}`, { bodyHtml: '<p>Text</p>' }, 1);
  }
  expect(await passing()).toEqual(['products', 'payments', 'shipping', 'policies']);

  // And back again.
  await admin('PUT', '/policies/privacy', { bodyHtml: '' }, 2);
  await admin('DELETE', `/shipping/zones/${home}`);
  expect(await passing()).toEqual(['products', 'payments']);
});
