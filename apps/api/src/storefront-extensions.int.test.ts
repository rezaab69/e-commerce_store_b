// P8-WP6 Verify, against PostgreSQL, Valkey and the API: the headless starter kit sells with nothing
// but the public API, paid later or at a provider; and what an app adds to a store's pages is what
// the store agreed to and switched on (ADR-030).
import { createHash, randomUUID } from 'node:crypto';

import { type Kept, Shop } from '@sb/headless-starter/shop';
import { createStorefrontClient } from '@sb/sdk/storefront';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, startHarness } from '../test/api-harness.ts';
import { apiFetch } from '../test/contract-check.ts';
import { setApiAccess } from '../test/staff-limit.ts';
import { openTestShop, type TestShop } from '../test/test-shop.ts';
// The bank is of the test alone, and of no module's interface.
import { fakeBank } from './modules/payments/infrastructure/fake-provider.ts';

const { database } = inject('testServices');
const OWN_SITE = 'https://shop.example.test';
const REDIRECT = 'https://app.example.com/callback';
const VERIFIER = 'v'.repeat(43);

let harness: Harness;
let system: Pool;
let shop: TestShop;
let publishableKey: string;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  shop = await openTestShop(harness, system, 'headless');
  const key = await shop.admin('POST', '/publishable-keys', {
    name: 'Our own site',
    allowedOrigins: [OWN_SITE],
  });
  publishableKey = String(key.key);
  await setApiAccess(harness.api, database.system, shop.store.storeUuid);
}, 120_000);

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

const client = () =>
  createStorefrontClient({
    baseUrl: harness.url,
    publishableKey,
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set('origin', OWN_SITE);
      return apiFetch(input instanceof Request ? input.url : String(input), { ...init, headers });
    },
  });

/** The kit in a browser of its own. */
function browser(): Shop {
  const values = new Map<string, string>();
  const kept: Kept = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
  return new Shop(client(), kept, () => Promise.resolve());
}

describe('the headless starter kit (P8.6.3)', () => {
  /** From the catalog to the choice of how to pay. */
  async function readyToPay(kit: Shop) {
    await shop.variant(5);
    const { data } = await kit.products();
    const product = await kit.product(data[0]?.handle ?? '');
    const variant = product.variants.find(({ available }) => available);
    const added = await kit.add(variant?.id ?? '');
    expect(added.itemCount).toBe(1);
    await kit.setContact({
      email: `${randomUUID().slice(0, 8)}@example.test`,
      address: {
        firstName: 'Ada',
        lastName: 'Lovelace',
        address1: 'Hauptstraße 1',
        city: 'Berlin',
        postalCode: '10115',
        countryCode: 'DE',
      },
    });
    const { rates } = await kit.shipping();
    const cart = await kit.chooseShipping(rates[0]?.code ?? '');
    const { data: methods } = await kit.paymentMethods();
    return { total: cart.totals.total, methods, title: product.title };
  }

  it('completes a purchase that is paid on delivery', async () => {
    const kit = browser();
    const { methods, title, total } = await readyToPay(kit);
    const method = methods.find(({ flow }) => flow === 'manual') ?? null;
    const paid = await kit.pay({ method, total, termsAccepted: true, returnUrl: OWN_SITE });
    if (paid.kind !== 'order') throw new Error('It leads to a provider');
    const order = await kit.order(paid.token);
    expect(order).toMatchObject({ status: 'open', financialStatus: 'pending', lines: [{ title }] });
    expect(order.totals.total).toEqual(total);
    await expect(kit.cart()).resolves.toBeNull();
  });

  it('completes a purchase that is paid at a provider, which returns to the merchant’s own site', async () => {
    const kit = browser();
    const { methods, total } = await readyToPay(kit);
    const method = methods.find(({ flow }) => flow === 'redirect') ?? null;
    const payment = { method, total, termsAccepted: true };
    await expect(
      kit.pay({ ...payment, returnUrl: 'https://elsewhere.example.test/return' }),
    ).rejects.toMatchObject({ status: 422 });
    const left = await kit.pay({ ...payment, returnUrl: `${OWN_SITE}/checkout/return` });
    expect(left.kind).toBe('redirect');
    const { rows } = await system.query<{ id: string; ref: string }>(
      `SELECT id, provider_ref AS ref FROM tenant.payment_sessions
        WHERE store_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [shop.store.storeUuid],
    );
    const [session] = rows;
    if (session === undefined) throw new Error('There is no payment');
    const back = new URL(fakeBank.payments.get(session.ref)?.returnUrl ?? '');
    expect(back.origin).toBe(OWN_SITE);
    fakeBank.pay(session.ref);
    const token = await kit.finish(back.search);
    const order = await kit.order(token ?? '');
    expect(order).toMatchObject({ financialStatus: 'paid', totals: { total } });
  });
});

describe('what an app adds to a store (P8.6.1, P8.6.2)', () => {
  const GUIDE = {
    kind: 'block',
    handle: 'size-guide',
    name: 'Size guide',
    url: 'https://app.example.com/guide',
    consent: 'none',
  };
  const PIXEL = {
    kind: 'pixel',
    handle: 'measure',
    name: 'Measure',
    url: 'https://app.example.com/pixel',
    consent: 'marketing',
  };
  let app: { readonly id: string; readonly secret: string };

  const maker = (method: string, suffix: string, body?: unknown) =>
    harness.call(method, `/admin/v1/organizations/${shop.store.organizationId}/apps${suffix}`, {
      cookie: shop.store.cookie,
      ...(body === undefined ? {} : { body }),
    });

  async function install(): Promise<void> {
    const request = {
      clientId: app.id,
      redirectUri: REDIRECT,
      codeChallenge: createHash('sha256').update(VERIFIER).digest('base64url'),
      codeChallengeMethod: 'S256',
      scope: '',
      state: '',
    };
    const consent = await shop.admin(
      'GET',
      `/app-authorizations?${String(new URLSearchParams(request))}`,
    );
    expect((consent.extensions as unknown[]).length).toBeGreaterThan(0);
    const agreed = await shop.admin('POST', '/app-authorizations', request);
    const code = new URL(String(agreed.redirectUrl)).searchParams.get('code') ?? '';
    const traded = await fetch(`${harness.url}/oauth/v1/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: app.id,
        client_secret: app.secret,
        code,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
      }),
    });
    expect(traded.status, await traded.text()).toBe(200);
  }

  const installation = async () => {
    const { data } = await shop.admin('GET', '/app-installations');
    const [first] = data as { id: string; extensions: { handle: string; isActive: boolean }[] }[];
    if (first === undefined) throw new Error('It is not installed');
    return first;
  };
  const shown = async () => (await client().getStorefrontStore()).appExtensions;
  /** As the storefront hears of it: named with its app, for the template that places it. */
  const shownAs = ({ consent, handle, kind, name, url }: typeof GUIDE) => ({
    id: `${app.id}/${handle}`,
    kind,
    name,
    url,
    consent,
  });

  it('is declared with the app: a pixel needs consent, and a handle names one thing', async () => {
    const definition = {
      name: 'Sizes',
      permissions: ['products:read'],
      redirectUrls: [REDIRECT],
      storeId: shop.store.storeId,
    };
    for (const wrong of [
      [{ ...PIXEL, consent: 'none' }],
      [{ ...GUIDE, consent: 'analytics' }],
      [GUIDE, GUIDE],
      [{ ...GUIDE, url: 'http://app.example.com/guide' }],
      [{ ...GUIDE, handle: 'Size guide' }],
    ]) {
      const refused = await maker('POST', '', { ...definition, extensions: wrong });
      expect(refused.status, refused.text).toBe(422);
    }
    const made = await maker('POST', '', { ...definition, extensions: [GUIDE, PIXEL] });
    expect(made.status, made.text).toBe(201);
    app = { id: (made.body.app as { id: string }).id, secret: String(made.body.clientSecret) };
    await expect(shown()).resolves.toEqual([]);
  });

  it('is there once the store agreed, and a pixel once it is switched on', async () => {
    await install();
    await expect(shown()).resolves.toEqual([shownAs(GUIDE)]);
    const { extensions, id } = await installation();
    expect(extensions.map(({ handle, isActive }) => [handle, isActive])).toEqual([
      ['size-guide', false],
      ['measure', false],
    ]);
    const path = `/app-installations/${id}/extensions`;
    await shop.admin('PUT', path, { active: ['measure'] });
    await expect(shown()).resolves.toEqual([shownAs(GUIDE), shownAs(PIXEL)]);
    const { rows } = await system.query<{ data: unknown }>(
      `SELECT payload->'active' AS data FROM platform.outbox_events
        WHERE type = 'app.extensions_changed' AND store_id = $1`,
      [shop.store.storeUuid],
    );
    expect(rows).toEqual([{ data: ['measure'] }]);
  });

  it('keeps the address the store agreed to, and goes with the app', async () => {
    const moved = { ...GUIDE, url: 'https://elsewhere.example.com/guide' };
    const changed = await maker('PATCH', `/${app.id}`, { extensions: [moved, PIXEL] });
    expect(changed.status, changed.text).toBe(200);
    await expect(shown()).resolves.toContainEqual(shownAs(GUIDE));
    await install();
    await expect(shown()).resolves.toContainEqual(shownAs(moved));
    // It is still on: it is the same pixel.
    await expect(shown()).resolves.toHaveLength(2);
    await shop.admin('DELETE', `/app-installations/${(await installation()).id}`);
    await expect(shown()).resolves.toEqual([]);
  });
});
