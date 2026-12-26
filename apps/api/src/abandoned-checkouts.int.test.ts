// Abandoned checkouts end to end (P6-WP3 Verify): HTTP into the API and the worker, with PostgreSQL
// and Valkey in containers. A shopper who agreed to marketing and stays away gets one email, whose
// link opens the very cart they left; the order made of it counts as recovered. Nobody else is
// written to: not those who did not agree, who took it back, or who have bought in the meantime.
import { randomUUID } from 'node:crypto';

import { CART_TOKEN_HEADER, etagOf, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
import { UnitOfWork } from './runtime/database/unit-of-work.ts';
import { AbandonedCarts } from './modules/cart/index.ts';

const { database } = inject('testServices');
const EVENTUALLY = { timeout: 20_000, interval: 100 };
const HOUR_MS = 60 * 60 * 1000;

type Body = Record<string, unknown>;

interface Checkout {
  readonly id: string;
  readonly token: string;
  readonly email: string;
}

let harness: Harness;
let system: Pool;
let store: Merchant;
let key: string;
let cash: string;
let mug: string;

async function admin(method: string, path: string, body?: unknown, version?: unknown) {
  const reply = await harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie: store.cookie,
    headers: {
      'idempotency-key': randomUUID(),
      ...(version === undefined ? {} : { 'if-match': etagOf(Number(version)) }),
    },
    ...(body === undefined ? {} : { body }),
  });
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

function ask(method: string, path: string, body?: unknown, token?: string) {
  return harness.call(method, `/storefront/v1${path}`, {
    headers: {
      [PUBLISHABLE_KEY_HEADER]: key,
      ...(token === undefined ? {} : { [CART_TOKEN_HEADER]: token }),
    },
    ...(body === undefined ? {} : { body }),
  });
}

async function shop(...asked: Parameters<typeof ask>): Promise<Body> {
  const reply = await ask(...asked);
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

async function recovery(settings: Body): Promise<void> {
  const { version } = await admin('GET', '/settings/checkout');
  await admin('PATCH', '/settings/checkout', { recovery: settings }, version);
}

/** A cart of two mugs whose shopper gave their email and left. */
async function left(details: Body = {}): Promise<Checkout> {
  const email = `left-${randomUUID()}@example.com`;
  const cart = await shop('POST', '/carts', {
    lines: [{ variantId: mug, quantity: 2, properties: [{ name: 'Engraving', value: 'Ada' }] }],
    note: 'For Ada',
  });
  const token = String(cart.token);
  await shop('PATCH', `/carts/${String(cart.id)}`, { email, ...details }, token);
  return { id: String(cart.id), token, email };
}

function uuidOf({ id }: Checkout): string {
  const decoded = decodeTypeId(ID_PREFIXES.cart, id);
  if (!decoded.ok) throw new Error(id);
  return decoded.value;
}

/** Time passes for these carts, and the worker looks. */
async function hoursPass(hours: number, ...checkouts: readonly Checkout[]): Promise<number> {
  await system.query(
    `UPDATE tenant.carts SET expires_at = expires_at - $1 * interval '1 millisecond',
       updated_at = updated_at - $1 * interval '1 millisecond' WHERE id = ANY($2)`,
    [hours * HOUR_MS, checkouts.map(uuidOf)],
  );
  const context = { storeId: store.storeUuid, actor: { kind: 'system', task: 'test' } as const };
  return harness.worker
    .get(UnitOfWork, { strict: false })
    .run(context, () => harness.worker.get(AbandonedCarts, { strict: false }).detect(10));
}

async function listed({ id }: Checkout): Promise<Body> {
  const { data } = await admin('GET', '/abandoned-checkouts?limit=100');
  const found = (data as Body[]).find((checkout) => checkout.id === id);
  if (found === undefined) throw new Error(`${id} is not listed`);
  return found;
}

const decided = (checkout: Checkout, status: string): Promise<Body> =>
  vi.waitFor(async () => {
    const found = await listed(checkout);
    expect(found.recoveryEmail).toBe(status);
    return found;
  }, EVENTUALLY);

const sentTo = (email: string) => harness.sent.filter(({ to }) => to === email);

/** The cart and the token that the link of the email carries. */
function linkOf(email: string): { readonly id: string; readonly token: string; readonly url: URL } {
  const [message] = sentTo(email);
  const [link = ''] = /https?:\/\/\S+\/cart\/restore\/\S+/.exec(message?.text ?? '') ?? [];
  const url = new URL(link);
  const [, , , id = '', token = ''] = url.pathname.split('/');
  return { id, token, url };
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('left');
  key = String((await admin('POST', '/publishable-keys', { name: 'Headless' })).key);
  const zone = await admin('POST', '/shipping/zones', {
    name: 'Germany',
    countries: [{ countryCode: 'DE' }],
  });
  await admin('POST', `/shipping/zones/${String(zone.id)}/rates`, {
    name: 'Standard',
    kind: 'flat',
    price: { amount: 0 },
  });
  const method = await admin('POST', '/payments/providers', {
    provider: 'cash_on_delivery',
    displayName: 'Cash on delivery',
    enabled: true,
  });
  cash = String(method.id);
  const product = await admin('POST', '/products', {
    title: 'Mug',
    status: 'active',
    variants: [{ price: { amount: 1_000 }, inventoryTracked: false }],
  });
  mug = String((product.variants as { id: string }[])[0]?.id);
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

async function order({ id, token, email }: Checkout): Promise<Body> {
  const path = `/carts/${id}`;
  const shippingAddress = {
    firstName: 'Ada',
    lastName: 'Lovelace',
    address1: 'Hauptstraße 1',
    city: 'Berlin',
    postalCode: '10115',
    countryCode: 'DE',
  };
  await shop('PATCH', path, { email, shippingAddress }, token);
  const { rates } = await shop('GET', `${path}/shipping-rates`, undefined, token);
  const [rate] = rates as { code: string }[];
  await shop('PUT', `${path}/shipping-rate`, { code: rate?.code }, token);
  const done = await shop('POST', `${path}/complete`, { paymentMethodId: cash }, token);
  return done.order as Body;
}

describe('a checkout that was left (P6-WP3 Verify, CHK-010)', () => {
  it('is brought back by one email whose link opens the same cart, and counts as recovered', async () => {
    await admin('POST', '/discounts', {
      code: 'COMEBACK',
      value: { kind: 'percentage', percentageBps: 1_000 },
      target: { type: 'order' },
    });
    await recovery({ enabled: true, afterHours: 10, discountCode: 'comeback' });
    const checkout = await left({ marketingOptIn: true });

    expect(await hoursPass(9, checkout)).toBe(0);
    expect(await hoursPass(1, checkout)).toBe(1);
    // Found once, however often the worker looks.
    expect(await hoursPass(1, checkout)).toBe(0);
    expect(await decided(checkout, 'sent')).toMatchObject({
      email: checkout.email,
      status: 'open',
      lines: [{ title: 'Mug', quantity: 2 }],
      value: { amount: 2_000 },
      openedAt: null,
      order: null,
    });

    const [message, ...others] = sentTo(checkout.email);
    expect(others).toEqual([]);
    expect(message?.text).toContain('COMEBACK');
    const link = linkOf(checkout.email);
    expect(link.id).toBe(checkout.id);
    expect(link.url.searchParams.get('code')).toBe('COMEBACK');

    const kept = await shop('GET', `/carts/${checkout.id}`, undefined, checkout.token);
    const restored = await shop('GET', `/carts/${link.id}`, undefined, link.token);
    expect(restored).toMatchObject({
      email: checkout.email,
      note: 'For Ada',
      lines: [{ quantity: 2, properties: [{ name: 'Engraving', value: 'Ada' }] }],
    });
    expect(restored.lines).toEqual(kept.lines);
    expect((await listed(checkout)).openedAt).toEqual(expect.any(String));

    const placed = await order({ ...checkout, token: link.token });
    expect(await listed(checkout)).toMatchObject({
      status: 'recovered',
      order: { name: placed.name, total: { amount: 2_000 } },
    });
    const recovered = await admin('GET', '/abandoned-checkouts?status=recovered');
    expect(recovered.data).toHaveLength(1);
  });

  it('ends its email with a link that takes the reader out of every later one', async () => {
    const checkout = await left({ marketingOptIn: true });
    await hoursPass(11, checkout);
    await decided(checkout, 'sent');
    const [message] = sentTo(checkout.email);
    const token = message?.unsubscribeUrl?.split('/').at(-1) ?? '';
    expect(message?.text).toContain(message?.unsubscribeUrl);

    await shop('PUT', `/email-preferences/${token}`, { marketing: false });
    const later = await shop('POST', '/carts', { lines: [{ variantId: mug, quantity: 1 }] });
    const again = { id: String(later.id), token: String(later.token), email: checkout.email };
    await shop('PATCH', `/carts/${again.id}`, { email: again.email }, again.token);
    await hoursPass(11, again);

    await decided(again, 'no_consent');
    expect(sentTo(checkout.email)).toHaveLength(1);
  });

  it('is only listed when its shopper did not agree, has bought since, or the store sends none', async () => {
    const quiet = await left();
    const buyer = await left({ marketingOptIn: true });
    await hoursPass(11, quiet);
    const second = await shop('POST', '/carts', { lines: [{ variantId: mug, quantity: 1 }] });
    await order({ id: String(second.id), token: String(second.token), email: buyer.email });
    await hoursPass(11, buyer);
    await decided(quiet, 'no_consent');
    await decided(buyer, 'not_needed');

    await recovery({ enabled: false, afterHours: 10, discountCode: '' });
    const off = await left({ marketingOptIn: true });
    await hoursPass(11, off);
    await decided(off, 'off');
    const subjects = [quiet, buyer, off].flatMap(({ email }) =>
      sentTo(email).map(({ subject }) => subject),
    );
    // The buyer's own order is confirmed; nobody is reminded of a cart.
    expect(subjects.filter((subject) => !subject.startsWith('Order'))).toEqual([]);
  });

  it('is not one without an email, without lines, or left long ago', async () => {
    const nameless = await shop('POST', '/carts', { lines: [{ variantId: mug, quantity: 1 }] });
    const empty = await left();
    const [line] = (await shop('GET', `/carts/${empty.id}`, undefined, empty.token)).lines as {
      id: string;
    }[];
    await shop('DELETE', `/carts/${empty.id}/lines/${String(line?.id)}`, undefined, empty.token);
    const old = await left();
    await hoursPass(24 * 8, old);

    const found = await hoursPass(11, { id: String(nameless.id), token: '', email: '' }, empty);
    expect(found).toBe(0);
  });
});
