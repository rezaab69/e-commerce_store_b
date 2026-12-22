// Customers end to end (P4-WP3 Verify): HTTP into the API, and the worker's emails, with PostgreSQL
// and Valkey in containers. The same email in two stores is two independent customers, and a
// session of one store is none on the other; codes work once and five times wrong at most; staff
// find, change and disable customers; the cart follows the customer; what has ended is deleted.
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  CART_TOKEN_HEADER,
  CUSTOMER_TOKEN_HEADER,
  etagOf,
  PUBLISHABLE_KEY_HEADER,
} from '@sb/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { SignInUseCases } from './application/sign-in.ts';

const { database } = inject('testServices');

type Body = Record<string, unknown>;

let harness: Harness;
let system: Pool;
let lamps: Merchant;
let mugs: Merchant;
let keys: ReadonlyMap<Merchant, string>;

const newEmail = (name = 'ada') => `${name}-${randomUUID().slice(0, 8)}@example.com`;

function shop(
  store: Merchant,
  method: string,
  path: string,
  options: {
    readonly body?: unknown;
    readonly session?: string;
    readonly headers?: Record<string, string>;
  } = {},
) {
  return harness.call(method, `/storefront/v1${path}`, {
    headers: {
      [PUBLISHABLE_KEY_HEADER]: keys.get(store) ?? '',
      ...(options.session === undefined ? {} : { [CUSTOMER_TOKEN_HEADER]: options.session }),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: options.body }),
  });
}

function admin(store: Merchant, method: string, path: string, body?: unknown, version?: unknown) {
  return harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie: store.cookie,
    ...(body === undefined ? {} : { body }),
    ...(version === undefined ? {} : { headers: { 'if-match': etagOf(Number(version)) } }),
  });
}

/** Asks the store for a code; answers the one the worker emailed. */
async function codeFor(store: Merchant, email: string): Promise<string> {
  const before = harness.sent.length;
  const asked = await shop(store, 'POST', '/customers/auth/code', { body: { email } });
  expect(asked.status, asked.text).toBe(202);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const message = harness.sent
      .slice(before)
      .find(({ to, subject }) => to === email && subject.includes(store.storeName));
    const code = message === undefined ? undefined : /^\d{6}/.exec(message.subject)?.[0];
    if (code !== undefined) return code;
    await sleep(50);
  }
  throw new Error(`no code reached ${email}`);
}

function verify(store: Merchant, email: string, code: string) {
  return shop(store, 'POST', '/customers/auth/verify', { body: { email, code } });
}

async function signIn(store: Merchant, email: string) {
  const answered = await verify(store, email, await codeFor(store, email));
  expect(answered.status, answered.text).toBe(200);
  return {
    session: String(answered.body.token),
    customerId: String((answered.body.customer as Body).id),
  };
}

const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  lamps = await harness.merchantWithStore('lamps');
  mugs = await harness.merchantWithStore('mugs');
  const created = new Map<Merchant, string>();
  for (const store of [lamps, mugs]) {
    const key = await admin(store, 'POST', '/publishable-keys', { name: 'Headless' });
    created.set(store, String(key.body.key));
  }
  keys = created;
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

describe('one email in two stores (P4-WP3 Verify)', () => {
  it('is two independent customers, and a session of one store is none on the other', async () => {
    const email = newEmail();
    const atLamps = await signIn(lamps, email);
    const atMugs = await signIn(mugs, email);
    expect(atLamps.customerId).not.toBe(atMugs.customerId);

    const renamed = await shop(lamps, 'PATCH', '/customers/me', {
      session: atLamps.session,
      body: { firstName: 'Ada', acceptsMarketing: true },
    });
    expect(renamed.body).toMatchObject({
      firstName: 'Ada',
      marketing: { accepted: true, source: 'account' },
    });
    const other = await shop(mugs, 'GET', '/customers/me', { session: atMugs.session });
    expect(other.body).toMatchObject({
      email,
      firstName: '',
      marketing: { accepted: false, changedAt: null, source: null },
    });

    for (const [store, session] of [
      [mugs, atLamps.session],
      [lamps, atMugs.session],
    ] as const) {
      const refused = await shop(store, 'GET', '/customers/me', { session });
      expect(refused.status).toBe(401);
      // Nor can it be ended from there.
      expect((await shop(store, 'POST', '/customers/auth/logout', { session })).status).toBe(204);
    }
    const still = await shop(lamps, 'GET', '/customers/me', { session: atLamps.session });
    expect(still.status).toBe(200);
  });

  it('gets a code that works only where it was asked for', async () => {
    const email = newEmail();
    const code = await codeFor(lamps, email);
    const elsewhere = await codeFor(mugs, email);

    if (code !== elsewhere) expect((await verify(mugs, email, code)).status).toBe(422);
    expect((await verify(lamps, email, code)).status).toBe(200);
  });
});

describe('signing in with a code (IDN-013)', () => {
  it('keeps neither the code nor the token, and takes the code once', async () => {
    const email = newEmail();
    const code = await codeFor(lamps, email);
    const { rows } = await system.query<{ code_hash: string }>(
      'select code_hash from tenant.customer_auth_codes where email = $1',
      [email],
    );
    expect(rows[0]?.code_hash).toMatch(/^[0-9a-f]{64}$/);

    const first = await verify(lamps, email.toUpperCase(), code);
    expect(first.status, first.text).toBe(200);
    const second = await verify(lamps, email, code);
    expect(second.status).toBe(422);
    expect(second.body.errors).toMatchObject([{ path: 'code', code: 'invalid_code' }]);
    const sessions = await system.query(
      'select 1 from tenant.customer_sessions where token_hash = $1',
      [first.body.token],
    );
    expect(sessions.rowCount).toBe(0);
  });

  it('counts wrong attempts though each is refused, also when they come at once', async () => {
    const email = newEmail();
    const code = await codeFor(lamps, email);

    const answers = await Promise.all(
      Array.from({ length: 5 }, () => verify(lamps, email, wrong(code))),
    );

    expect(answers.map(({ status }) => status)).toEqual([422, 422, 422, 422, 422]);
    expect((await verify(lamps, email, code)).status).toBe(422);
  });

  it('is limited per email', async () => {
    const email = newEmail();
    const ask = () => shop(lamps, 'POST', '/customers/auth/code', { body: { email } });
    for (let count = 0; count < 5; count += 1) expect((await ask()).status).toBe(202);

    const limited = await ask();

    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('ends with signing out', async () => {
    const { session } = await signIn(lamps, newEmail());

    expect((await shop(lamps, 'POST', '/customers/auth/logout', { session })).status).toBe(204);
    expect((await shop(lamps, 'GET', '/customers/me', { session })).status).toBe(401);
  });

  it('is offered only while the merchant offers accounts', async () => {
    const { session } = await signIn(mugs, newEmail());
    const settings = await admin(mugs, 'GET', '/settings/customer-accounts');
    expect(settings.body).toMatchObject({ enabled: true });

    const off = await admin(
      mugs,
      'PATCH',
      '/settings/customer-accounts',
      { enabled: false },
      settings.body.version,
    );
    expect(off.status, off.text).toBe(200);
    expect((await shop(mugs, 'GET', '/store')).body.customerAccounts).toBe(false);
    const asked = await shop(mugs, 'POST', '/customers/auth/code', { body: { email: newEmail() } });
    expect(asked.status).toBe(403);
    expect((await shop(mugs, 'GET', '/customers/me', { session })).status).toBe(403);

    await admin(mugs, 'PATCH', '/settings/customer-accounts', { enabled: true }, off.body.version);
    expect((await shop(mugs, 'GET', '/customers/me', { session })).status).toBe(200);
  });
});

describe('customers for staff (CUS-001, CUS-002)', () => {
  it('are found by name and email, and are who later signs in', async () => {
    const email = newEmail('grace');
    const surname = `Hopper${randomUUID().slice(0, 6)}`;
    const created = await admin(lamps, 'POST', '/customers', {
      email,
      firstName: 'Grace',
      lastName: surname,
      note: 'Collects in person',
      tags: ['vip'],
    });
    expect(created.status, created.text).toBe(201);
    expect(created.body).toMatchObject({
      state: 'guest',
      ordersCount: 0,
      totalSpent: { amount: 0, currency: 'EUR' },
      addresses: [],
    });
    const again = await admin(lamps, 'POST', '/customers', { email: email.toUpperCase() });
    expect(again.status).toBe(409);

    for (const q of [`grace ${surname}`.toLowerCase(), email.slice(0, 12)]) {
      const found = await admin(lamps, 'GET', `/customers?q=${encodeURIComponent(q)}`);
      expect((found.body.data as Body[]).map(({ id }) => id)).toEqual([created.body.id]);
    }
    const none = await admin(lamps, 'GET', '/customers?q=%25');
    expect(none.body.data).toEqual([]);

    const { customerId } = await signIn(lamps, email);
    expect(customerId).toBe(created.body.id);
    const registered = await admin(lamps, 'GET', `/customers/${customerId}`);
    expect(registered.body).toMatchObject({ state: 'registered', note: 'Collects in person' });
  });

  it('are listed page by page', async () => {
    const first = await admin(lamps, 'GET', '/customers?limit=1');
    const { nextCursor } = first.body.page as { nextCursor: string };
    const second = await admin(lamps, 'GET', `/customers?limit=1&cursor=${nextCursor}`);

    const [a] = first.body.data as Body[];
    const [b] = second.body.data as Body[];
    expect(b?.id).not.toBe(a?.id);
    expect(String(b?.createdAt) <= String(a?.createdAt)).toBe(true);
  });

  it('are signed out when disabled, and cannot come back until enabled', async () => {
    const email = newEmail();
    const { session, customerId } = await signIn(lamps, email);
    const { body: before } = await admin(lamps, 'GET', `/customers/${customerId}`);
    const path = `/customers/${customerId}`;

    const disabled = await admin(lamps, 'PATCH', path, { disabled: true }, before.version);
    expect(disabled.body).toMatchObject({ state: 'disabled' });
    expect((await shop(lamps, 'GET', '/customers/me', { session })).status).toBe(401);
    // The same answer as for any other email, though nothing is sent.
    const asked = await shop(lamps, 'POST', '/customers/auth/code', { body: { email } });
    expect(asked.status).toBe(202);

    const stale = await admin(lamps, 'PATCH', path, { disabled: false }, before.version);
    expect(stale.status).toBe(412);
    await admin(lamps, 'PATCH', path, { disabled: false }, disabled.body.version);
    await signIn(lamps, email);
  });

  it('cannot take another customer’s email', async () => {
    const [mine, theirs] = [newEmail(), newEmail()];
    const created = await admin(lamps, 'POST', '/customers', { email: mine });
    await admin(lamps, 'POST', '/customers', { email: theirs });

    const refused = await admin(
      lamps,
      'PATCH',
      `/customers/${String(created.body.id)}`,
      { email: theirs },
      created.body.version,
    );

    expect(refused.status).toBe(409);
  });

  it('record who changed them', async () => {
    const { session, customerId } = await signIn(lamps, newEmail());
    await shop(lamps, 'PATCH', '/customers/me', { session, body: { lastName: 'Lovelace' } });

    const { rows } = await system.query<{ type: string; actor_type: string; payload: Body }>(
      `select type, actor_type, payload from platform.outbox_events
        where payload->>'customerId' = $1 order by occurred_at, id`,
      [customerId],
    );
    expect(rows).toEqual([
      { type: 'customer.created', actor_type: 'shopper', payload: { customerId } },
      { type: 'customer.updated', actor_type: 'shopper', payload: { customerId } },
    ]);
  });
});

describe('addresses', () => {
  const HOME = {
    address1: '1 Main St',
    postalCode: '10115',
    city: 'Berlin',
    countryCode: 'DE',
  };

  it('are the customer’s own, with one default', async () => {
    const { session } = await signIn(lamps, newEmail());
    const add = (body: Body) => shop(lamps, 'POST', '/customers/me/addresses', { session, body });
    const list = async () =>
      (await shop(lamps, 'GET', '/customers/me/addresses', { session })).body.data as Body[];

    const [first, second] = await Promise.all([add(HOME), add({ ...HOME, city: 'Bonn' })]);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect((await list()).map(({ isDefault }) => isDefault)).toEqual([true, false]);

    const [preferred, spare] = await list();
    await shop(lamps, 'PATCH', `/customers/me/addresses/${String(spare?.id)}`, {
      session,
      body: { isDefault: true },
    });
    expect((await list())[0]?.id).toBe(spare?.id);

    const { session: stranger } = await signIn(lamps, newEmail());
    const foreign = await shop(lamps, 'DELETE', `/customers/me/addresses/${String(spare?.id)}`, {
      session: stranger,
    });
    expect(foreign.status).toBe(404);

    await shop(lamps, 'DELETE', `/customers/me/addresses/${String(spare?.id)}`, { session });
    expect(await list()).toMatchObject([{ id: preferred?.id, isDefault: true }]);
  });

  it('have the fields their country needs, in its form (CHK-003)', async () => {
    const { session } = await signIn(lamps, newEmail());
    const add = (body: Body) => shop(lamps, 'POST', '/customers/me/addresses', { session, body });
    const refused = await add({ ...HOME, countryCode: 'US', regionCode: 'Atlantis' });
    expect(refused.status).toBe(422);
    expect(refused.body.errors).toMatchObject([{ path: 'regionCode', code: 'unknown_region' }]);

    const american = { ...HOME, countryCode: 'US', regionCode: 'california', postalCode: '94103' };
    const added = await add(american);
    expect(added.body).toMatchObject({ regionCode: 'CA', postalCode: '94103' });
    const path = `/customers/me/addresses/${String(added.body.id)}`;
    const moved = await shop(lamps, 'PATCH', path, { session, body: { countryCode: 'GB' } });
    expect(moved.body.errors).toMatchObject([{ path: 'postalCode', code: 'invalid_postal_code' }]);
  });
});

describe('the cart of a signed-in customer (CRT-004)', () => {
  async function variant(): Promise<string> {
    const created = await admin(lamps, 'POST', '/products', {
      title: `Lamp ${randomUUID().slice(0, 8)}`,
      status: 'active',
      variants: [{ price: { amount: 500 }, inventoryTracked: false }],
    });
    return String((created.body.variants as Body[])[0]?.id);
  }

  async function cartOf(variantId: string, quantity: number) {
    const { body } = await shop(lamps, 'POST', '/carts', {
      body: { lines: [{ variantId, quantity }] },
    });
    return { id: String(body.id), token: String(body.token) };
  }

  const claim = (session: string, cart: Body | null) =>
    shop(lamps, 'POST', '/carts/claim', { session, body: { cart } });

  it('is merged with the one left on another device', async () => {
    const email = newEmail();
    const [desk, floor] = [await variant(), await variant()];
    const phone = await signIn(lamps, email);
    await claim(phone.session, await cartOf(desk, 3));
    const laptop = await signIn(lamps, email);

    const merged = await claim(laptop.session, await cartOf(floor, 1));

    expect(merged.status, merged.text).toBe(200);
    expect(
      (merged.body.lines as Body[]).map(({ variantId, quantity }) => [variantId, quantity]),
    ).toEqual([
      [floor, 1],
      [desk, 3],
    ]);
    const read = await shop(lamps, 'GET', `/carts/${String(merged.body.id)}`, {
      headers: { [CART_TOKEN_HEADER]: String(merged.body.token) },
    });
    expect(read.status).toBe(200);
    // The phone finds the same cart by claiming again.
    expect((await claim(phone.session, null)).body.id).toBe(merged.body.id);
  });

  it('is one however many devices sign in at once', async () => {
    const email = newEmail();
    const lamp = await variant();
    const { session } = await signIn(lamps, email);
    const devices = await Promise.all([cartOf(lamp, 1), cartOf(lamp, 2), cartOf(lamp, 4)]);

    const claims = await Promise.all(devices.map((cart) => claim(session, cart)));
    expect(claims.map(({ status }) => status)).toEqual([200, 200, 200]);

    const last = await claim(session, null);
    expect(last.body.itemCount).toBe(4);
    expect(last.body.lines).toHaveLength(1);
  });

  it('is not claimed without a session', async () => {
    const cart = await cartOf(await variant(), 1);

    expect((await claim('A'.repeat(43), cart)).status).toBe(401);
  });
});

describe('what has ended (security §11)', () => {
  it('is deleted a day later, and nothing else', async () => {
    const [gone, kept] = [newEmail('gone'), newEmail('kept')];
    const old = await signIn(lamps, gone);
    const live = await signIn(lamps, kept);
    await system.query(
      `update tenant.customer_auth_codes set expires_at = now() - interval '25 hours'
        where email = $1`,
      [gone],
    );
    await shop(lamps, 'POST', '/customers/auth/logout', { session: old.session });
    await system.query(
      `update tenant.customer_sessions set revoked_at = now() - interval '25 hours'
        where revoked_at is not null and store_id = $1`,
      [lamps.storeUuid],
    );

    const units = harness.api.get(UnitOfWork, { strict: false });
    await units.run(
      { storeId: lamps.storeUuid, actor: { kind: 'system', task: 'cleanup test' } },
      () => harness.api.get(SignInUseCases, { strict: false }).deleteEnded(),
    );

    const codes = await system.query<{ email: string }>(
      'select email::text from tenant.customer_auth_codes where email = any($1::text[])',
      [[gone, kept]],
    );
    expect(codes.rows).toEqual([{ email: kept }]);
    const ended = await system.query(
      'select 1 from tenant.customer_sessions where store_id = $1 and revoked_at is not null',
      [lamps.storeUuid],
    );
    expect(ended.rowCount).toBe(0);
    expect((await shop(lamps, 'GET', '/customers/me', { session: live.session })).status).toBe(200);
  });
});
