// Discount codes end to end (P4-WP5 Verify): HTTP into the API with PostgreSQL and Valkey in
// containers. A merchant creates codes; shoppers apply and remove them and are told why one does not
// apply; and uses claimed at the same moment never exceed a limit, for the store or for a customer.
import {
  CART_TOKEN_HEADER,
  DISCOUNT_REFUSALS,
  etagOf,
  PUBLISHABLE_KEY_HEADER,
} from '@sb/contracts';
import { createUuidV7Generator, decodeTypeId, ID_PREFIXES, money, systemClock } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { type Basket, DiscountRedemptions } from './index.ts';

const { database } = inject('testServices');
const ids = createUuidV7Generator({ clock: systemClock });

interface Cart extends Record<string, unknown> {
  readonly id: string;
  readonly token: string;
}

let harness: Harness;
let system: Pool;
let store: Merchant;
let other: Merchant;
/** Of the storefront of `store`. */
let publishableKey: string;
/** Of a mug at 10.00 in the collection Summer, and a lamp at 40.00 in none. */
const variants = new Map<string, string>();
const products = new Map<string, string>();
let summer: string;

function admin(
  method: string,
  path: string,
  body?: unknown,
  { version, merchant = store }: { version?: unknown; merchant?: Merchant } = {},
) {
  return harness.call(method, `/admin/v1/stores/${merchant.storeId}${path}`, {
    cookie: merchant.cookie,
    ...(body === undefined ? {} : { body }),
    ...(version === undefined ? {} : { headers: { 'if-match': etagOf(Number(version)) } }),
  });
}

async function created(path: string, body: unknown, merchant = store) {
  const reply = await admin('POST', path, body, { merchant });
  expect(reply.status, reply.text).toBe(201);
  return reply.body;
}

const PERCENT = { value: { kind: 'percentage', percentageBps: 1_000 } };

async function shop(method: string, path: string, cart: Cart | null, body?: unknown) {
  return harness.call(method, `/storefront/v1/carts${path}`, {
    headers: {
      [PUBLISHABLE_KEY_HEADER]: publishableKey,
      ...(cart === null ? {} : { [CART_TOKEN_HEADER]: cart.token }),
    },
    ...(body === undefined ? {} : { body }),
  });
}

async function cartOf(items: Readonly<Record<string, number>>): Promise<Cart> {
  const lines = Object.entries(items).map(([name, quantity]) => ({
    variantId: variants.get(name),
    quantity,
  }));
  const reply = await shop('POST', '', null, { lines });
  expect(reply.status, reply.text).toBe(201);
  return reply.body as Cart;
}

const apply = (cart: Cart, code: string) =>
  shop('POST', `/${cart.id}/discount-codes`, cart, { code });

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('discounts');
  other = await harness.merchantWithStore('neighbours');
  publishableKey = String((await created('/publishable-keys', { name: 'Test' })).key);
  for (const [title, amount] of [
    ['mug', 1_000],
    ['lamp', 4_000],
  ] as const) {
    const product = await created('/products', {
      title,
      status: 'active',
      variants: [{ price: { amount }, inventoryTracked: false }],
    });
    products.set(title, String(product.id));
    variants.set(title, String((product.variants as { id: string }[])[0]?.id));
  }
  const collection = await created('/collections', { title: 'Summer', published: true });
  summer = String(collection.id);
  const filled = await admin(
    'PUT',
    `/collections/${summer}/products`,
    { productIds: [products.get('mug')] },
    { version: collection.version },
  );
  expect(filled.status, filled.text).toBe(200);
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

describe('a merchant’s discounts', () => {
  it('are created, found, changed and deleted', async () => {
    const discount = await created('/discounts', {
      ...PERCENT,
      code: 'Mugs-10',
      title: 'Mugs 10% off',
      target: { type: 'products', ids: [products.get('mug')] },
      usageLimit: 3,
    });
    expect(discount).toMatchObject({
      code: 'Mugs-10',
      state: 'active',
      usedCount: 0,
      target: { type: 'products', items: [{ id: products.get('mug'), title: 'mug' }] },
    });
    const path = `/discounts/${String(discount.id)}`;
    const duplicate = await admin('POST', '/discounts', { ...PERCENT, code: 'MUGS-10' });
    expect(duplicate).toMatchObject({ status: 409, body: { errors: [{ code: 'taken' }] } });

    const change = {
      target: { type: 'collections', ids: [summer] },
      startsAt: '2030-01-01T00:00:00.000Z',
    };
    const changed = await admin('PATCH', path, change, { version: discount.version });
    expect(changed, changed.text).toMatchObject({
      status: 200,
      body: {
        state: 'scheduled',
        usageLimit: 3,
        target: { items: [{ id: summer, title: 'Summer' }] },
      },
    });
    const late = await admin('PATCH', path, { title: 'x' }, { version: discount.version });
    expect(late.status).toBe(412);
    // The code of another discount, and its own in another case.
    await created('/discounts', { ...PERCENT, code: 'TAKEN' });
    const version = changed.body.version;
    expect((await admin('PATCH', path, { code: 'taken' }, { version })).status).toBe(409);
    const recased = await admin('PATCH', path, { code: 'MUGS-10' }, { version });
    expect(recased).toMatchObject({ status: 200, body: { code: 'MUGS-10' } });

    const codes = async (query: string) => {
      const reply = await admin('GET', `/discounts?${query}`);
      return (reply.body.data as { code: string }[]).map(({ code }) => code);
    };
    await expect(codes('state=scheduled')).resolves.toEqual(['MUGS-10']);
    await expect(codes('q=10%25')).resolves.toEqual(['MUGS-10']);
    await expect(codes('state=active&q=mugs')).resolves.toEqual([]);

    const removed = await admin('DELETE', path, undefined, { version: recased.body.version });
    expect(removed.status, removed.text).toBe(204);
    expect((await admin('GET', path)).status).toBe(404);
  });

  it('refuse targets of another store', async () => {
    const reply = await admin(
      'POST',
      '/discounts',
      { ...PERCENT, code: 'THEIRS', target: { type: 'collections', ids: [summer] } },
      { merchant: other },
    );
    expect(reply).toMatchObject({
      status: 422,
      body: { errors: [{ path: 'target.ids[0]', code: 'not_found' }] },
    });
  });
});

describe('a shopper’s code (P4.5.4)', () => {
  it.each([
    ['PCT', { value: { kind: 'percentage', percentageBps: 2_500 } }, 1_500],
    ['AMT', { value: { kind: 'fixed_amount', amount: { amount: 700 } } }, 700],
    ['SUMMER', { ...PERCENT, target: { type: 'collections' } }, 200],
    [
      'LAMP',
      { value: { kind: 'fixed_amount', amount: { amount: 9_999 } }, target: { type: 'products' } },
      4_000,
    ],
    ['SHIP', { value: { kind: 'free_shipping' } }, 0],
  ] as const)('%s takes off what it should', async (code, discount, off) => {
    const target = 'target' in discount ? discount.target : null;
    const targets = target?.type === 'collections' ? [summer] : [products.get('lamp')];
    await created('/discounts', {
      ...discount,
      code,
      ...(target === null ? {} : { target: { ...target, ids: targets } }),
    });
    const cart = await cartOf({ mug: 2, lamp: 1 });
    const applied = await apply(cart, code.toLowerCase());
    expect(applied, applied.text).toMatchObject({
      status: 200,
      body: {
        discounts: [{ code, applicable: true, reason: null, amount: { amount: off } }],
        totals: {
          subtotal: { amount: 6_000 },
          discountTotal: { amount: off },
          total: { amount: 6_000 - off },
        },
      },
    });
    const removed = await shop('DELETE', `/${cart.id}/discount-codes/${code.toLowerCase()}`, cart);
    expect(removed).toMatchObject({
      status: 200,
      body: { discounts: [], totals: { total: { amount: 6_000 } } },
    });
  });

  it('is refused with the reason, and the cart keeps the code it has', async () => {
    const past = { startsAt: '2020-01-01T00:00:00.000Z', endsAt: '2021-01-01T00:00:00.000Z' };
    const cases = {
      not_active: { enabled: false },
      not_started: { startsAt: '2090-01-01T00:00:00.000Z' },
      expired: past,
      no_eligible_items: { target: { type: 'collections', ids: [summer] } },
      minimum_subtotal: { minSubtotal: { amount: 4_001 } },
      minimum_quantity: { minQuantity: 2 },
    };
    await created('/discounts', { ...PERCENT, code: 'KEPT' });
    const cart = await cartOf({ lamp: 1 });
    expect((await apply(cart, 'kept')).status).toBe(200);
    for (const [reason, fields] of Object.entries(cases)) {
      expect(DISCOUNT_REFUSALS).toContain(reason);
      const code = reason.toUpperCase();
      await created('/discounts', { ...PERCENT, ...fields, code });
      const refused = await apply(cart, code);
      expect(refused, reason).toMatchObject({
        status: 422,
        body: { code: 'discount_not_applicable', meta: { reason } },
      });
    }
    // Another store's code is no code at all.
    await created('/discounts', { ...PERCENT, code: 'NEXT-DOOR' }, other);
    expect(await apply(cart, 'NEXT-DOOR')).toMatchObject({
      status: 422,
      body: { meta: { reason: 'not_found' } },
    });
    const now = await shop('GET', `/${cart.id}`, cart);
    expect(now.body).toMatchObject({ discounts: [{ code: 'KEPT', amount: { amount: 400 } }] });
  });

  it('stops when the merchant turns it off, and the cart says why', async () => {
    const discount = await created('/discounts', { ...PERCENT, code: 'BRIEF' });
    const cart = await cartOf({ lamp: 1 });
    await apply(cart, 'BRIEF');
    await admin(
      'PATCH',
      `/discounts/${String(discount.id)}`,
      { enabled: false },
      { version: discount.version },
    );
    const now = await shop('GET', `/${cart.id}`, cart);
    expect(now.body).toMatchObject({
      discounts: [{ code: 'BRIEF', applicable: false, reason: 'not_active' }],
      totals: { discountTotal: { amount: 0 }, total: { amount: 4_000 } },
    });
  });
});

describe('simultaneous uses (P4.5.3, DSC-002)', () => {
  const OFF = money(100, 'EUR');

  function basket(who: Partial<Basket> = {}): Basket {
    const line = { id: ids.next(), productId: ids.next(), quantity: 1 };
    return {
      cartId: ids.next(),
      customerId: null,
      email: null,
      currency: 'EUR',
      lines: [{ ...line, unitPrice: money(1_000, 'EUR') }],
      ...who,
    };
  }

  /** Each in its own transaction, as each checkout is. */
  function inUnit<T>(use: (redemptions: DiscountRedemptions) => Promise<T>): Promise<T> {
    const units = harness.api.get(UnitOfWork, { strict: false });
    const redemptions = harness.api.get(DiscountRedemptions, { strict: false });
    const actor = { kind: 'system', task: 'test' } as const;
    return units.run({ storeId: store.storeUuid, actor }, () => use(redemptions));
  }

  const claim = (code: string, of: Basket) =>
    inUnit((redemptions) => redemptions.claim(code, of, OFF));
  const release = ({ cartId }: Basket) => inUnit((redemptions) => redemptions.release(cartId));

  async function counted(id: unknown): Promise<{ used: number; redemptions: number }> {
    const decoded = decodeTypeId(ID_PREFIXES.discount, String(id));
    if (!decoded.ok) throw new Error('not a discount');
    const { rows } = await system.query<{ used: number; redemptions: number }>(
      `select used_count as used,
              (select count(*)::int from tenant.discount_redemptions r
                where r.discount_id = d.id) as redemptions
         from tenant.discounts d where id = $1`,
      [decoded.value],
    );
    const [row] = rows;
    if (row === undefined) throw new Error('no discount');
    return row;
  }

  it('never exceed the limit, over and over', async () => {
    const usageLimit = 5;
    const { id } = await created('/discounts', { ...PERCENT, code: 'FIRST-FIVE', usageLimit });
    let held: Basket[] = [];
    for (let round = 0; round < 5; round += 1) {
      const baskets = Array.from({ length: 30 }, () => basket());
      const results = await Promise.all(
        baskets.map(async (each) => ({ each, claimed: await claim('first-five', each) })),
      );
      const won = results.filter(({ claimed }) => claimed.ok);
      expect(won).toHaveLength(usageLimit - held.length);
      for (const { claimed } of results) {
        if (!claimed.ok) expect(claimed.error.meta).toEqual({ reason: 'usage_limit_reached' });
      }
      held = [...held, ...won.map(({ each }) => each)];
      await expect(counted(id)).resolves.toEqual({ used: usageLimit, redemptions: usageLimit });
      // Some are cancelled at the same moment: their uses are free again, once each.
      const cancelled = held.splice(0, round + 1);
      await Promise.all(cancelled.flatMap((each) => [release(each), release(each)]));
      const left = usageLimit - cancelled.length;
      await expect(counted(id)).resolves.toEqual({ used: left, redemptions: left });
    }
  });

  it('never exceed it while others are released, and the count stays that of the uses', async () => {
    const usageLimit = 4;
    const { id } = await created('/discounts', { ...PERCENT, code: 'CHURN', usageLimit });
    let holding = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 24 }, async () => {
        for (let turn = 0; turn < 6; turn += 1) {
          const mine = basket();
          const claimed = await claim('CHURN', mine);
          if (!claimed.ok) continue;
          holding += 1;
          most = Math.max(most, holding);
          await new Promise((resolve) => setTimeout(resolve, 20));
          // Before the release commits: afterwards another may hold it.
          holding -= 1;
          await release(mine);
        }
      }),
    );
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(usageLimit);
    await expect(counted(id)).resolves.toEqual({ used: 0, redemptions: 0 });
  });

  it('hold for one customer, by account and by email in any case', async () => {
    const { id } = await created('/discounts', {
      ...PERCENT,
      code: 'ONCE',
      usageLimitPerCustomer: 1,
    });
    const customerId = ids.next();
    const baskets = Array.from({ length: 20 }, (_, index) =>
      index % 2 === 0
        ? basket({ customerId, email: 'Ada@example.com' })
        : basket({ email: 'ada@EXAMPLE.com' }),
    );
    const results = await Promise.all(baskets.map((each) => claim('ONCE', each)));
    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
    await expect(claim('ONCE', basket({ email: 'eva@example.com' }))).resolves.toMatchObject({
      ok: true,
    });
    await expect(counted(id)).resolves.toEqual({ used: 2, redemptions: 2 });
  });

  it('are one for one cart, and none when its unit of work fails', async () => {
    const { id, version } = await created('/discounts', { ...PERCENT, code: 'TWICE' });
    const mine = basket();
    const results = await Promise.all(Array.from({ length: 5 }, () => claim('TWICE', mine)));
    expect(results.every(({ ok }) => ok)).toBe(true);
    await expect(counted(id)).resolves.toEqual({ used: 1, redemptions: 1 });

    const failing = inUnit(async (redemptions) => {
      await redemptions.claim('TWICE', basket(), OFF);
      throw new Error('the payment provider refused');
    });
    await expect(failing).rejects.toThrow('refused');
    await expect(counted(id)).resolves.toEqual({ used: 1, redemptions: 1 });

    // Once used it stays, and the admin says how often.
    const path = `/discounts/${String(id)}`;
    expect((await admin('DELETE', path, undefined, { version })).status).toBe(409);
    expect((await admin('GET', path)).body).toMatchObject({ usedCount: 1 });
  });
});
