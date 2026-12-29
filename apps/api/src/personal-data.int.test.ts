// A person asks for their data and then to be forgotten (P7.6.1; CUS-006): they shop, write and are
// written about everywhere a store keeps something of people; their copy has all of it, and after
// the erasure a search of every table of the database finds nothing of them.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, startHarness } from '../test/api-harness.ts';
import { openTestShop, type ShopCart, type TestShop, uuidOf } from '../test/test-shop.ts';
import { copyingPersonalData } from './runtime/database/personal-data-lock.ts';
import { UnitOfWork } from './runtime/database/unit-of-work.ts';

const { database } = inject('testServices');

/** Words that appear nowhere but in this person's data. */
const EMAIL = 'zenobia.quillfeather@example.test';
const TRACES = ['quillfeather', 'zenobia', 'nachtigallenweg', '5550123', 'marzipanweg'];
const ADDRESS = {
  firstName: 'Zenobia',
  lastName: 'Quillfeather',
  address1: 'Nachtigallenweg 77',
  city: 'Berlin',
  postalCode: '10115',
  countryCode: 'DE',
  phone: '+49 30 5550123',
};

let harness: Harness;
let system: Pool;
let shop: TestShop;
let variantId: string;
let customerId: string;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  shop = await openTestShop(harness, system, 'forgotten');
  variantId = await shop.variant(20);
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

const path = (rest: string): string => `/admin/v1/stores/${shop.store.storeId}${rest}`;
const erase = (id = customerId) =>
  harness.call('POST', path(`/customers/${id}/actions/erase`), { cookie: shop.store.cookie });
const orderOf = async (cart: ShopCart): Promise<Uuid> => {
  const { rows } = await system.query<{ id: Uuid }>(
    'SELECT id FROM tenant.orders WHERE cart_id = $1',
    [uuidOf(ID_PREFIXES.cart, cart.id)],
  );
  if (rows[0] === undefined) throw new Error('The cart became no order');
  return rows[0].id;
};

/** A cart of the person, up to the payment. */
async function cartOfPerson(email = EMAIL): Promise<ShopCart> {
  const cart = await shop.readyCart(variantId);
  const contact = await shop.call('PATCH', `/carts/${cart.id}`, cart, {
    email,
    phone: ADDRESS.phone,
    shippingAddress: ADDRESS,
    billingAddress: { ...ADDRESS, address1: 'Marzipanweg 3' },
    note: 'Please ring at Quillfeather',
    attributes: [{ name: 'Gift for', value: 'Zenobia' }],
  });
  expect(contact.status, contact.text).toBe(200);
  return cart;
}

/**
 * Identifiers and hashes, which are random: among the many of a whole run of the suites, some hold
 * the digits of the phone by chance.
 */
const RANDOM = '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32,}';

/** Every table with a row that names the person, whatever the column. */
async function traces(): Promise<readonly string[]> {
  const { rows: tables } = await system.query<{ name: string }>(
    `SELECT format('%I.%I', n.nspname, c.relname) AS name
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('tenant', 'platform') AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      ORDER BY 1`,
  );
  expect(tables.length).toBeGreaterThan(80);
  const found: string[] = [];
  for (const { name } of tables) {
    const { rowCount } = await system.query(
      `SELECT 1 FROM ${name} t
        WHERE t::text ILIKE ANY ($1) AND regexp_replace(t::text, $2, '', 'g') ILIKE ANY ($1)
        LIMIT 1`,
      [TRACES.map((word) => `%${word}%`), RANDOM],
    );
    if (rowCount !== 0) found.push(name);
  }
  return found;
}

describe('the data map (P7.6.5)', () => {
  it('accounts for every column that is tagged as personal data, and for no other', async () => {
    const { rows } = await system.query<{ name: string }>(
      `SELECT format('%s.%s.%s', n.nspname, c.relname, a.attname) AS name
         FROM pg_description d
         JOIN pg_class c ON c.oid = d.objoid AND NOT c.relispartition
         JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.objsubid
        WHERE d.description = 'pii'`,
    );
    const map = await readFile(
      new URL('../../../docs/compliance/data-map.md', import.meta.url),
      'utf8',
    );
    const listed = [...map.matchAll(/`((?:tenant|platform)\.\w+\.\w+)`/g)].map(([, name]) => name);
    expect(listed.toSorted()).toEqual(rows.map(({ name }) => name).toSorted());
  });
});

describe('a customer’s personal data (P7.6.1)', () => {
  it('is everywhere they shopped, wrote and were written about', async () => {
    const { storeUuid } = shop.store;
    const paid = await cartOfPerson();
    expect((await shop.completeWithCash(paid)).status).toBeLessThan(300);
    const orderId = await orderOf(paid);
    const order = encodeTypeId(ID_PREFIXES.order, orderId);
    await cartOfPerson(EMAIL.toUpperCase());

    const { rows } = await system.query<{ customer_id: Uuid }>(
      'SELECT customer_id FROM tenant.orders WHERE id = $1',
      [orderId],
    );
    const customer = rows[0]?.customer_id;
    if (customer === undefined) throw new Error('The order has no customer');
    customerId = encodeTypeId(ID_PREFIXES.customer, customer);
    await shop.admin('POST', `/customers/${customerId}/addresses`, ADDRESS);
    await shop.admin('POST', `/customers/${customerId}/events`, {
      message: 'Zenobia called about the mug',
    });
    await shop.admin('POST', `/orders/${order}/events`, {
      message: 'Quillfeather prefers mornings',
    });
    await shop.admin('POST', `/draft-orders`, {
      email: EMAIL,
      message: 'Dear Zenobia',
      shippingAddress: ADDRESS,
      lines: [{ variantId, quantity: 1 }],
    });

    const session = randomUUID();
    const statements: [string, unknown[]][] = [
      [
        `INSERT INTO tenant.form_submissions (store_id, form, email, payload, created_at)
         VALUES ($1, 'contact', $2, '{"name":"Zenobia","message":"Hello"}', now())`,
        [storeUuid, EMAIL],
      ],
      [
        `INSERT INTO tenant.email_messages (store_id, type, is_test, to_email, subject, status, attempts, dedupe_key, created_at, updated_at)
         VALUES ($1, 'order_confirmation', false, $2, 'Thank you, Zenobia', 'sent', 1, gen_random_uuid()::text, now(), now())`,
        [storeUuid, EMAIL],
      ],
      [
        `INSERT INTO tenant.customer_auth_codes (store_id, email, attempts, expires_at, created_at)
         VALUES ($1, $2, 0, now(), now())`,
        [storeUuid, EMAIL],
      ],
      [
        `INSERT INTO tenant.customer_sessions (store_id, customer_id, token_hash, user_agent, created_at, expires_at)
         VALUES ($1, $2, repeat('a', 64), 'Zenobia/1.0', now(), now() + interval '1 day')`,
        [storeUuid, customer],
      ],
      [
        `INSERT INTO tenant.reviews (store_id, product_id, order_id, status, rating, title, body, author_name, suspicions, created_at, updated_at)
         SELECT $1, v.product_id, $2, 'published', 5, 'Good', 'Says Quillfeather', 'Zenobia', '{}', now(), now()
           FROM tenant.product_variants v WHERE v.id = $3`,
        [storeUuid, orderId, uuidOf(ID_PREFIXES.variant, variantId)],
      ],
      [
        `WITH made AS (
           INSERT INTO tenant.metafield_definitions (store_id, owner_type, key, type, name, description, rules, is_visible, version, created_at, updated_at)
           VALUES ($1, 'customer', 'nickname', 'text', 'Nickname', '', '{}', false, 1, now(), now()) RETURNING id)
         INSERT INTO tenant.metafield_values (store_id, definition_id, owner_type, owner_id, value, updated_at)
         SELECT $1, made.id, 'customer', $2, '"Zenobia"', now() FROM made`,
        [storeUuid, customer],
      ],
      [
        `INSERT INTO tenant.analytics_events (store_id, occurred_at, type, session_id, visitor_id, path, source, order_id)
         VALUES ($1, now(), 'purchase', $2, NULL, '/', 'direct', $3),
                ($1, now(), 'page_view', $2, 'somebody', '/products/mug', 'direct', NULL)`,
        [storeUuid, session, orderId],
      ],
    ];
    for (const [statement, values] of statements) await system.query(statement, values);

    expect(await traces()).toEqual(
      expect.arrayContaining([
        'tenant.carts',
        'tenant.customer_addresses',
        'tenant.customer_auth_codes',
        'tenant.customer_events',
        'tenant.customers',
        'tenant.draft_orders',
        'tenant.email_messages',
        'tenant.form_submissions',
        'tenant.metafield_values',
        'tenant.order_events',
        'tenant.orders',
        'tenant.reviews',
      ]),
    );
  });

  it('comes in one copy, section by section', async () => {
    const reply = await harness.call('POST', path(`/customers/${customerId}/actions/export-data`), {
      cookie: shop.store.cookie,
    });
    expect(reply.status, reply.text).toBe(200);
    const sections = reply.body.sections as { section: string; records: unknown[] }[];
    expect(
      Object.fromEntries(sections.map(({ section, records }) => [section, records.length])),
    ).toEqual({
      customer: 1,
      orders: 1,
      carts: 3,
      drafts: 1,
      discounts: 0,
      messages: 1,
      reviews: 1,
      fields: 1,
      // The confirmation above, and the email of the draft order's or the order's own.
      emails: 2,
      visits: 2,
    });
    expect(reply.text).not.toContain('tokenHash');
  });

  it('stays while an order is not finished', async () => {
    const refused = await erase();
    expect(refused.status).toBe(409);
    expect(refused.body.meta).toMatchObject({ reason: 'open_orders' });
    expect(await traces()).toContain('tenant.customers');
  });

  it('is gone from every table after the erasure, and the accounts are not', async () => {
    const totals = async () =>
      (
        await system.query<{ id: Uuid; name: string; total_amount: string }>(
          `SELECT id, name, total_amount, currency_code, placed_at FROM tenant.orders WHERE store_id = $1`,
          [shop.store.storeUuid],
        )
      ).rows;
    const orderId = (await totals())[0]?.id;
    if (orderId === undefined) throw new Error('There is no order');
    const order = encodeTypeId(ID_PREFIXES.order, orderId);
    await shop.admin('POST', `/orders/${order}/mark-paid`);
    const { lines } = await shop.admin('GET', `/orders/${order}`);
    await shop.admin('POST', `/orders/${order}/fulfillments`, {
      lines: (lines as { id: string }[]).map(({ id }) => ({ lineId: id, quantity: 1 })),
      tracking: { company: 'DHL', number: 'QUILLFEATHER-1', url: '' },
      notify: false,
    });
    const before = await totals();

    const erased = await erase();
    expect(erased.status, erased.text).toBe(204);

    expect(await traces()).toEqual([]);
    expect(await totals()).toEqual(before);
    // The visit of the order is still counted, and nothing tells whose it was.
    const visit = await system.query(
      `SELECT DISTINCT order_id, cart_id, visitor_id FROM tenant.analytics_events WHERE store_id = $1`,
      [shop.store.storeUuid],
    );
    expect(visit.rows).toEqual([{ order_id: null, cart_id: null, visitor_id: null }]);
    // The order can still be read by staff, and the customer cannot be found.
    expect((await shop.admin('GET', `/orders/${order}`)).email).toBe('');
    expect((await erase()).status).toBe(404);
  });

  it('is another person’s when they come back with the same email', async () => {
    const cart = await cartOfPerson();
    expect((await shop.completeWithCash(cart)).status).toBeLessThan(300);
    const { rows } = await system.query<{ customer_id: Uuid }>(
      'SELECT customer_id FROM tenant.orders WHERE id = $1',
      [await orderOf(cart)],
    );
    const [again] = rows;
    if (again === undefined) throw new Error('The order has no customer');
    expect(encodeTypeId(ID_PREFIXES.customer, again.customer_id)).not.toBe(customerId);
  });

  it('is not written down again by a job that read it just before', async () => {
    const { rows } = await system.query<{ id: Uuid }>(
      `SELECT id FROM tenant.customers WHERE store_id = $1 AND email = $2`,
      [shop.store.storeUuid, EMAIL],
    );
    const [person] = rows;
    if (person === undefined) throw new Error('Nobody has the email');
    await system.query(
      `UPDATE tenant.orders SET status = 'cancelled' WHERE store_id = $1 AND email = $2`,
      [shop.store.storeUuid, EMAIL],
    );
    const units = harness.api.get(UnitOfWork, { strict: false });
    let erasing: ReturnType<typeof erase> | undefined;
    let isErased = false;
    await units.run(shop.context, async () => {
      await copyingPersonalData(units)();
      erasing = erase(encodeTypeId(ID_PREFIXES.customer, person.id));
      void erasing.then(() => {
        isErased = true;
      });
      // Long enough for an erasure that does not wait.
      await sleep(1_000);
      expect(isErased).toBe(false);
      await units.controlTransaction()?.execute(sql`
        INSERT INTO tenant.email_messages (store_id, type, is_test, to_email, status, attempts, dedupe_key, created_at, updated_at)
        VALUES (${shop.store.storeUuid}, 'order_cancelled', false, ${EMAIL}, 'queued', 0, ${randomUUID()}, now(), now())`);
    });
    expect((await erasing)?.status).toBe(204);
    expect(await traces()).toEqual([]);
  });
});
