// From a new store to an open one (P5-WP9; TEN-007, TEN-008): sample data in and out, the password
// that keeps visitors away, and the launch once every check passes. Real PostgreSQL and Valkey.
import { etagOf, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { parseKeyRing, SERVICE_TOKEN, signToken } from '@sb/contracts/signed-token';
import { systemClock } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { LOCAL_DEFAULTS } from '../../env.ts';

const { database } = inject('testServices');

let harness: Harness;
let system: Pool;
let merchant: Merchant;

const admin = (method: string, suffix: string, body?: unknown, version?: number) =>
  harness.call(method, `/admin/v1/stores/${merchant.storeId}${suffix}`, {
    cookie: merchant.cookie,
    ...(body === undefined ? {} : { body }),
    ...(version === undefined ? {} : { headers: { 'if-match': etagOf(version) } }),
  });

/** A call of the platform's own storefront. */
function storefront(method: string, path: string, body?: unknown) {
  const keys = parseKeyRing(LOCAL_DEFAULTS.STOREFRONT_SERVICE_KEYS);
  const token = signToken(SERVICE_TOKEN, keys, { storeId: merchant.storeId }, systemClock.now());
  return harness.call(method, `/storefront/v1${path}`, {
    headers: { authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body }),
  });
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  merchant = await harness.merchantWithStore('launch');
});

beforeEach(() => harness.resetRateLimits());

afterAll(async () => {
  await harness.close();
  await system.end();
});

describe('sample data (P5.9.2)', () => {
  it('fills the store in its currency, and leaves with nothing else', async () => {
    const own = await admin('POST', '/products', { title: 'My own lamp', status: 'active' });
    expect(own.status, own.text).toBe(201);
    const added = await admin('POST', '/sample-data');
    expect(added.status, added.text).toBe(201);
    expect(added.body).toEqual({ products: 6, collections: 2 });
    expect((await admin('POST', '/sample-data')).status).toBe(409);

    const shown = await storefront('GET', '/products?limit=20');
    const products = shown.body.data as { title: string; price: { amount: number } }[];
    expect(products).toHaveLength(7);
    expect(products.find(({ title }) => title === 'Ceramic mug')?.price.amount).toBe(1_800);
    const collections = await storefront('GET', '/collections');
    const [first] = collections.body.data as { id: string }[];
    const inFirst = await storefront('GET', `/collections/${String(first?.id)}/products`);
    expect(inFirst.body.data).toHaveLength(3);

    // One deleted by hand, one renamed: what is left goes, whatever its name.
    const list = await admin('GET', '/products?q=Ceramic');
    const [mug] = list.body.data as { id: string; version: number }[];
    await admin('DELETE', `/products/${String(mug?.id)}`, undefined, mug?.version);
    expect((await admin('GET', '/sample-data')).body).toEqual({ products: 5, collections: 2 });
    expect((await admin('DELETE', '/sample-data')).status).toBe(204);
    const left = await admin('GET', '/products');
    expect((left.body.data as { title: string }[]).map(({ title }) => title)).toEqual([
      'My own lamp',
    ]);
    expect((await admin('GET', '/collections')).body.data).toEqual([]);
    expect((await admin('GET', '/sample-data')).body).toEqual({ products: 0, collections: 0 });
  });
});

describe('the password of the storefront (TEN-007)', () => {
  it('is never shown, opens the store for those who have it, and is limited', async () => {
    const read = await admin('GET', '/settings/storefront');
    expect(read.body).toMatchObject({ isPasswordEnabled: false, hasPassword: false });
    const version = Number(read.body.version);
    const without = await admin(
      'PATCH',
      '/settings/storefront',
      { isPasswordEnabled: true },
      version,
    );
    expect(without.status).toBe(422);
    const set = await admin(
      'PATCH',
      '/settings/storefront',
      { isPasswordEnabled: true, password: 'open sesame', homeTitle: 'Lamps & light' },
      version,
    );
    expect(set.status, set.text).toBe(200);
    expect(set.text).not.toMatch(/sesame|argon2/);
    expect(set.body).toMatchObject({ isPasswordEnabled: true, hasPassword: true });

    const profile = await storefront('GET', '/store');
    expect(profile.body).toMatchObject({
      isPasswordProtected: true,
      home: { title: 'Lamps & light', description: null },
    });
    const opened = await storefront('POST', '/password', { password: 'open sesame' });
    expect(opened.body).toEqual({ accessKey: profile.body.accessKey });
    // A headless storefront learns that there is a password, never its key.
    const key = await admin('POST', '/publishable-keys', { name: 'Shop' });
    const headless = await harness.call('GET', '/storefront/v1/store', {
      headers: { [PUBLISHABLE_KEY_HEADER]: String(key.body.key) },
    });
    expect(headless.body).toMatchObject({ isPasswordProtected: true, accessKey: null });

    expect((await storefront('POST', '/password', { password: 'wrong' })).status).toBe(403);
    const { rows } = await system.query<{ summary: unknown }>(
      `select summary from tenant.audit_logs
        where store_id = $1 and action = 'settings.storefront_updated'`,
      [merchant.storeUuid],
    );
    expect(JSON.stringify(rows)).toContain('password');
    expect(JSON.stringify(rows)).not.toContain('sesame');
  });
});

describe('the launch (TEN-008)', () => {
  it('waits for every check, then opens the store', async () => {
    const early = await admin('POST', '/launch');
    expect(early.status).toBe(409);
    expect((early.body.errors as { path: string }[]).map(({ path }) => path)).toEqual([
      'payments',
      'shipping',
      'policies',
      'email',
    ]);
    for (const type of ['refund', 'privacy', 'terms', 'shipping']) {
      const policy = await admin('GET', `/policies/${type}`);
      await admin(
        'PUT',
        `/policies/${type}`,
        { bodyHtml: '<p>Text</p>' },
        Number(policy.body.version),
      );
    }
    const made = async (path: string, body: object) => {
      const reply = await admin('POST', path, body);
      expect(reply.status, reply.text).toBe(201);
      return String(reply.body.id);
    };
    const zone = await made('/shipping/zones', {
      name: 'Home',
      countries: [{ countryCode: 'DE' }],
    });
    const price = { amount: 490 };
    await made(`/shipping/zones/${zone}/rates`, { name: 'Standard', kind: 'flat', price });
    await made('/payments/providers', {
      provider: 'cash_on_delivery',
      displayName: 'Cash',
      enabled: true,
    });
    const ready = (await admin('GET', '/launch-readiness')).body;
    expect((ready.checks as { passed: boolean }[]).filter(({ passed }) => !passed)).toEqual([]);
    expect(ready).toMatchObject({
      isReady: true,
      isEmailVerified: false,
      launchedAt: null,
      suggestions: [
        { suggestion: 'theme', done: false },
        { suggestion: 'domain', done: false },
      ],
    });

    const unverified = await admin('POST', '/launch');
    expect(unverified.status).toBe(409);
    expect(unverified.body.errors).toMatchObject([{ path: 'email', code: 'not_verified' }]);
    await system.query('update platform.users set email_verified_at = now() where email = $1', [
      merchant.email,
    ]);
    const launched = await admin('POST', '/launch');
    expect(launched.status, launched.text).toBe(200);
    expect(launched.body.launchedAt).toEqual(expect.any(String));
    expect((await storefront('GET', '/store')).body).toMatchObject({
      isPasswordProtected: false,
      accessKey: null,
    });
    // The password is kept, off, for another time.
    expect((await admin('GET', '/settings/storefront')).body).toMatchObject({
      isPasswordEnabled: false,
      hasPassword: true,
    });
    const again = await admin('POST', '/launch');
    expect(again.body.launchedAt).toBe(launched.body.launchedAt);
  });
});
