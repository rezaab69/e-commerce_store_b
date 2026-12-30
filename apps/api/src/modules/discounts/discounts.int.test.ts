// Discounts end to end (P4-WP5 and P6-WP2 Verify): HTTP into the API with PostgreSQL and Valkey in
// containers. A merchant creates codes; shoppers apply and remove them and are told why one does not
// apply; and uses claimed at the same moment never exceed a limit, for the store or for a customer.
import {
  CART_TOKEN_HEADER,
  DISCOUNT_REFUSALS,
  etagOf,
  PUBLISHABLE_KEY_HEADER,
} from '@sb/contracts';
import {
  createUuidV7Generator,
  decodeTypeId,
  ID_PREFIXES,
  money,
  systemClock,
  type Uuid,
} from '@sb/core';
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

describe('automatic discounts and offers (P6-WP2)', () => {
  /** Turned off again, since an automatic discount is on every cart of the store. */
  async function during(discounts: readonly object[], use: () => Promise<void>): Promise<void> {
    const made = [];
    for (const body of discounts) made.push(await created('/discounts', body));
    try {
      await use();
    } finally {
      for (const { id } of made) {
        const { body } = await admin('GET', `/discounts/${String(id)}`);
        await admin('PATCH', `/discounts/${String(id)}`, { enabled: false }, body);
      }
    }
  }

  it('apply by priority where they combine, beside the shopper’s code', async () => {
    const mugs = { type: 'collections', ids: [summer] };
    const sale = {
      ...PERCENT,
      title: 'Summer sale',
      target: mugs,
      priority: 1,
      combinesWith: ['order'],
    };
    const rest = { ...PERCENT, title: 'Everything', priority: 2 };
    await created('/discounts', {
      code: 'BESIDE',
      value: { kind: 'fixed_amount', amount: { amount: 500 } },
      combinesWith: ['product'],
    });
    await during([sale, rest], async () => {
      const cart = await cartOf({ mug: 2, lamp: 1 });
      // The sale has the lower number, and "Everything" lets nothing beside it.
      expect(cart).toMatchObject({
        discounts: [],
        automaticDiscounts: [{ title: 'Summer sale', kind: 'percentage', amount: { amount: 200 } }],
        totals: { total: { amount: 5_800 } },
      });
      const both = await apply(cart, 'beside');
      expect(both.body, both.text).toMatchObject({
        discounts: [{ code: 'BESIDE', amount: { amount: 500 } }],
        automaticDiscounts: [{ title: 'Summer sale' }],
        totals: { total: { amount: 5_300 } },
      });
      // A code that would leave the cart dearer than the sale does.
      await created('/discounts', {
        code: 'WORSE',
        value: { kind: 'fixed_amount', amount: { amount: 100 } },
      });
      expect(await apply(await cartOf({ mug: 2, lamp: 1 }), 'worse')).toMatchObject({
        status: 422,
        body: { meta: { reason: 'better_discount' } },
      });
    });
    const after = await cartOf({ mug: 1 });
    expect(after).toMatchObject({ automaticDiscounts: [] });
  });

  it('buy X, get Y gives the cheapest, once per set, and is read back as it was made', async () => {
    const offer = {
      title: 'A mug with every lamp',
      value: { kind: 'percentage', percentageBps: 10_000 },
      buyXGetY: {
        buyQuantity: 1,
        getQuantity: 1,
        get: { type: 'collections', ids: [summer] },
        maxUsesPerOrder: 2,
      },
      target: { type: 'products', ids: [products.get('lamp')] },
    };
    await during([offer], async () => {
      const listed = await admin('GET', '/discounts?automatic=true&q=mug%20with');
      expect((listed.body.data as unknown[])[0]).toMatchObject({
        code: '',
        automatic: true,
        value: { kind: 'percentage', percentageBps: 10_000 },
        buyXGetY: {
          maxUsesPerOrder: 2,
          get: { type: 'collections', items: [{ id: summer, title: 'Summer' }] },
        },
        target: { items: [{ id: products.get('lamp'), title: 'lamp' }] },
        eligibility: { type: 'everyone' },
      });
      for (const [lamp, mug, off] of [
        [1, 3, 1_000],
        [3, 3, 2_000],
      ] as const) {
        expect(await cartOf({ lamp, mug })).toMatchObject({
          totals: { discountTotal: { amount: off } },
        });
      }
      expect(await cartOf({ lamp: 2 })).toMatchObject({ automaticDiscounts: [] });
    });
  });

  it('are for a segment only, which then cannot be deleted', async () => {
    const segment = await created('/segments', {
      name: 'Big spenders',
      conditions: [{ field: 'totalSpent', relation: 'at_least', value: 1 }],
    });
    const segmentId = String(segment.id);
    const discount = await created('/discounts', {
      ...PERCENT,
      code: 'SPENDERS',
      eligibility: { type: 'segments', ids: [segmentId] },
    });
    expect(discount.eligibility).toEqual({
      type: 'segments',
      items: [{ id: segmentId, title: 'Big spenders' }],
    });
    expect(await apply(await cartOf({ mug: 1 }), 'spenders')).toMatchObject({
      status: 422,
      body: { meta: { reason: 'sign_in_needed' } },
    });
    expect((await admin('DELETE', `/segments/${segmentId}`)).status).toBe(409);
    // Another store's segment is none of this store's.
    const theirs = await admin(
      'POST',
      '/discounts',
      { ...PERCENT, code: 'X', eligibility: { type: 'segments', ids: [segmentId] } },
      { merchant: other },
    );
    expect(theirs).toMatchObject({
      status: 422,
      body: { errors: [{ path: 'eligibility.ids[0]' }] },
    });
    const { id, version } = discount;
    const opened = await admin(
      'PATCH',
      `/discounts/${String(id)}`,
      { eligibility: { type: 'everyone' } },
      { version },
    );
    expect(opened.status, opened.text).toBe(200);
    expect((await admin('DELETE', `/segments/${segmentId}`)).status).toBe(204);
  });

  it('are reported from the orders that have them (DSC-006)', async () => {
    const today = new Date(systemClock.now()).toISOString().slice(0, 10);
    const yesterday = new Date(systemClock.now().getTime() - 86_400_000).toISOString().slice(0, 10);
    const tomorrow = new Date(systemClock.now().getTime() + 86_400_000).toISOString().slice(0, 10);
    const report = `/discount-report?from=${yesterday}&to=${tomorrow}`;
    const free = await created('/products', {
      title: 'card',
      status: 'active',
      variants: [{ price: { amount: 300 }, inventoryTracked: false, requiresShipping: false }],
    });
    variants.set('card', String((free.variants as { id: string }[])[0]?.id));
    const everything = {
      title: 'On the house',
      value: { kind: 'percentage', percentageBps: 10_000 },
    };
    await during([everything], async () => {
      for (const quantity of [1, 2]) {
        const cart = await cartOf({ card: quantity });
        await shop('PATCH', `/${cart.id}`, cart, { email: 'reader@example.com' });
        const done = await shop('POST', `/${cart.id}/complete`, cart, {});
        expect(done.status, done.text).toBe(200);
      }
    });
    const { body } = await admin('GET', report);
    expect(body).toMatchObject({
      currency: 'EUR',
      data: [
        {
          code: '',
          title: 'On the house',
          ordersCount: 2,
          discountTotal: { amount: 900, currency: 'EUR' },
          revenue: { amount: 0, currency: 'EUR' },
        },
      ],
    });
    const none = await admin('GET', `/discount-report?from=2020-01-01&to=2020-12-31`);
    expect(none.body.data).toEqual([]);
    expect((await admin('GET', `/discount-report?from=${today}&to=2020-01-01`)).status).toBe(422);
    expect((await admin('GET', report, undefined, { merchant: other })).body.data).toEqual([]);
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

  /** By code, as the tests name them; the checkout names discounts by identifier. */
  async function idOf(code: string): Promise<Uuid> {
    const { rows } = await system.query<{ id: Uuid }>(
      'select id from tenant.discounts where store_id = $1 and code = $2',
      [store.storeUuid, code],
    );
    const [row] = rows;
    if (row === undefined) throw new Error(`no discount ${code}`);
    return row.id;
  }

  const claim = async (code: string, of: Basket) => {
    const claims = [{ id: await idOf(code), code, amount: OFF }];
    return inUnit((redemptions) => redemptions.claim(claims, of));
  };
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

  it('of a unique code are one, however many bring it at once (P8.7.3, DSC-007)', async () => {
    const discount = await created('/discounts', {
      ...PERCENT,
      title: 'A letter to everybody',
      uniqueCodes: true,
    });
    const id = String(discount.id);
    const batches = `/discounts/${id}/code-batches`;
    const batch = await created(batches, { quantity: 20, prefix: 'hello' });
    expect(batch).toMatchObject({ prefix: 'HELLO', codesCount: 20, usedCount: 0 });
    const listOf = async () =>
      (await admin('GET', `${batches}/${String(batch.id)}/codes`)).body.data as {
        code: string;
        used: boolean;
      }[];
    const codes = (await listOf()).map(({ code }) => code);
    expect(new Set(codes).size).toBe(20);
    for (const code of codes) expect(code).toMatch(/^HELLO-[2-9A-HJ-NP-Z]{10}$/);

    // In a cart it reads as itself, however it was typed.
    const cart = await cartOf({ lamp: 1 });
    const applied = await apply(cart, codes[0]?.toLowerCase() ?? '');
    expect(applied.status, applied.text).toBe(200);
    expect(applied.body).toMatchObject({ discounts: [{ code: codes[0], applicable: true }] });

    const decoded = decodeTypeId(ID_PREFIXES.discount, id);
    if (!decoded.ok) throw new Error('not a discount');
    const use = (code: string | null, of: Basket) =>
      inUnit((redemptions) => redemptions.claim([{ id: decoded.value, code, amount: OFF }], of));
    const [first = '', second = ''] = codes;
    const baskets = Array.from({ length: 20 }, () => basket());
    const results = await Promise.all(baskets.map((each) => use(first, each)));
    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
    // The cart that has it now may bring it again; none claims the discount without a code.
    const winner = baskets[results.findIndex(({ ok }) => ok)] ?? basket();
    await expect(use(first, winner)).resolves.toMatchObject({ ok: true });
    await expect(use(null, basket())).resolves.toMatchObject({ ok: false });
    await expect(use(second, basket())).resolves.toMatchObject({ ok: true });
    await expect(counted(id)).resolves.toEqual({ used: 2, redemptions: 2 });
    const shown = await shop('GET', `/${cart.id}`, cart);
    expect(JSON.stringify(shown.body.discounts)).toContain('usage_limit_reached');

    // Given back, it works again; withdrawn, only the used ones stay.
    await release(winner);
    await expect(use(first, basket())).resolves.toMatchObject({ ok: true });
    expect((await admin('DELETE', `${batches}/${String(batch.id)}`)).status).toBe(204);
    expect((await listOf()).toSorted((a, b) => (a.code < b.code ? -1 : 1))).toEqual(
      [first, second].toSorted().map((code) => ({ code, used: true })),
    );
    await expect(use(codes[2] ?? '', basket())).resolves.toMatchObject({ ok: false });
  });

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
      await redemptions.claim([{ id: await idOf('TWICE'), code: 'TWICE', amount: OFF }], basket());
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
