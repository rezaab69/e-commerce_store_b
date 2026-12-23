// The cart end to end (P4-WP2 Verify): HTTP into the API with PostgreSQL and Valkey in containers.
// Lines are added, changed and removed; the cart is found again with its token only; concurrent
// changes to one cart are applied one after another; a changed price or an archived product is told
// once; and the nightly cleanup deletes what has expired and nothing else.
import { randomUUID } from 'node:crypto';

import {
  AMOUNT_MAX,
  CART_TOKEN_HEADER,
  etagOf,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  PUBLISHABLE_KEY_HEADER,
} from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, systemClock } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CartCleanup } from './application/cleanup.ts';
import { cartRepositoryOf } from './infrastructure/postgres-cart-repository.ts';

const { database } = inject('testServices');

type Body = Record<string, unknown>;

interface Line {
  readonly id: string;
  readonly quantity: number;
  readonly availability: Body;
  readonly unitPrice: Body;
}

interface Cart extends Body {
  readonly id: string;
  readonly token: string;
  readonly lines: readonly Line[];
  readonly itemCount: number;
  readonly version: number;
  readonly totals: { readonly total: { readonly amount: number } };
  readonly notices: readonly Body[];
}

let harness: Harness;
let system: Pool;
let merchant: Merchant;
let other: Merchant;
let keys: ReadonlyMap<Merchant, string>;

async function admin(method: string, suffix: string, body: unknown, version?: unknown) {
  const answered = await harness.call(method, `/admin/v1/stores/${merchant.storeId}${suffix}`, {
    cookie: merchant.cookie,
    body,
    ...(version === undefined ? {} : { headers: { 'if-match': etagOf(Number(version)) } }),
  });
  expect(answered.status, answered.text).toBeLessThan(300);
  return answered.body;
}

/** An active product with one variant; with `onHand`, tracked and no longer sold at zero. */
async function product(amount: number, onHand?: number) {
  const created = await admin('POST', '/products', {
    title: `Mug ${randomUUID().slice(0, 8)}`,
    status: 'active',
    variants: [{ price: { amount }, inventoryTracked: onHand !== undefined }],
  });
  const variantId = String((created.variants as { id: string }[])[0]?.id);
  if (onHand !== undefined) {
    await admin('POST', '/inventory/adjustments', {
      reason: 'received',
      changes: [{ variantId, onHand }],
    });
  }
  return { id: String(created.id), version: created.version, variantId };
}

function shop(
  method: string,
  path: string,
  options: {
    readonly body?: unknown;
    readonly cart?: Cart;
    readonly as?: Merchant;
    readonly headers?: Record<string, string>;
  } = {},
) {
  return harness.call(method, `/storefront/v1/carts${path}`, {
    headers: {
      [PUBLISHABLE_KEY_HEADER]: keys.get(options.as ?? merchant) ?? '',
      ...(options.cart === undefined ? {} : { [CART_TOKEN_HEADER]: options.cart.token }),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: options.body }),
  });
}

async function newCart(body: unknown = {}): Promise<Cart> {
  const created = await shop('POST', '', { body });
  expect(created.status, created.text).toBe(201);
  return created.body as unknown as Cart;
}

async function read(cart: Cart): Promise<Cart> {
  const answered = await shop('GET', `/${cart.id}`, { cart });
  expect(answered.status, answered.text).toBe(200);
  return answered.body as unknown as Cart;
}

function uuidOf(cart: Cart): string {
  const decoded = decodeTypeId(ID_PREFIXES.cart, cart.id);
  if (!decoded.ok) throw new Error('not a cart');
  return decoded.value;
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  merchant = await harness.merchantWithStore('carts');
  other = await harness.merchantWithStore('rival');
  const created = new Map<Merchant, string>();
  for (const owner of [merchant, other]) {
    const key = await harness.call('POST', `/admin/v1/stores/${owner.storeId}/publishable-keys`, {
      cookie: owner.cookie,
      body: { name: 'Headless' },
    });
    created.set(owner, String(key.body.key));
  }
  keys = created;
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

describe('the cart (P4-WP2)', () => {
  it('holds the dearest product the catalog allows', async () => {
    const dearest = await product(AMOUNT_MAX);

    const cart = await newCart({ lines: [{ variantId: dearest.variantId, quantity: 2 }] });

    expect((await read(cart)).totals.total.amount).toBe(2 * AMOUNT_MAX);
  });

  it('adds, changes and removes lines, and is there on the next visit', async () => {
    const mug = await product(1_250);
    const cart = await newCart({ note: 'Gift' });
    const properties = [{ name: 'Engraving', value: 'Ada' }];

    await shop('POST', `/${cart.id}/lines`, {
      cart,
      body: { variantId: mug.variantId, quantity: 2 },
    });
    const added = await shop('POST', `/${cart.id}/lines`, {
      cart,
      body: { variantId: mug.variantId, quantity: 1, properties },
    });
    expect(added.status, added.text).toBe(200);
    expect(added.headers.get('cache-control')).toBe('no-store');
    expect(added.body).toMatchObject({
      note: 'Gift',
      itemCount: 3,
      checkoutReady: true,
      lines: [{ quantity: 2 }, { quantity: 1, properties }],
      totals: { total: { amount: 3_750 }, shippingTotal: null, calculationVersion: 1 },
    });
    // The token is answered once.
    expect(added.body).not.toHaveProperty('token');

    const [plain, engraved] = (added.body as unknown as Cart).lines;
    await shop('PATCH', `/${cart.id}/lines/${String(plain?.id)}`, { cart, body: { quantity: 5 } });
    await shop('DELETE', `/${cart.id}/lines/${String(engraved?.id)}`, { cart });
    const visited = await read(cart);
    expect(visited.lines.map(({ quantity }) => quantity)).toEqual([5]);
    expect(visited.totals.total.amount).toBe(6_250);
    expect(visited.notices).toEqual([]);
  });

  it('is found with its token and in its store only, and keeps no token in the database', async () => {
    const cart = await newCart();
    const statuses = [
      await shop('GET', `/${cart.id}`),
      await shop('GET', `/${cart.id}`, { cart: { ...cart, token: 'x'.repeat(43) } }),
      await shop('GET', `/${cart.id}`, { cart, as: other }),
    ].map(({ status }) => status);

    expect(statuses).toEqual([404, 404, 404]);
    const { rows } = await system.query<{ row: string }>(
      'select to_jsonb(c)::text as row from tenant.carts c where id = $1',
      [uuidOf(cart)],
    );
    expect(rows[0]?.row).toBeDefined();
    expect(rows[0]?.row).not.toContain(cart.token);
  });

  it('refuses what cannot be bought', async () => {
    const [scarce, theirs] = [await product(900, 2), await newCart()];
    const tooMany = await shop('POST', `/${theirs.id}/lines`, {
      cart: theirs,
      body: { variantId: scarce.variantId, quantity: 3 },
    });
    expect([tooMany.status, tooMany.body.code, tooMany.body.meta]).toEqual([
      409,
      'insufficient_stock',
      { available: 2 },
    ]);
    const unknown = await shop('POST', `/${theirs.id}/lines`, {
      cart: theirs,
      body: { variantId: `var_${'0'.repeat(26)}`, quantity: 1 },
    });
    expect([unknown.status, unknown.body.code]).toEqual([422, 'validation_error']);
    expect((await read(theirs)).lines).toEqual([]);
  });

  it('applies concurrent changes one after another, losing none', async () => {
    const [mug, scarce] = [await product(100), await product(100, 5)];
    const cart = await newCart();
    const add = (variantId: string) =>
      shop('POST', `/${cart.id}/lines`, { cart, body: { variantId, quantity: 1 } });

    const unlimited = await Promise.all(Array.from({ length: 8 }, () => add(mug.variantId)));
    const limited = await Promise.all(Array.from({ length: 8 }, () => add(scarce.variantId)));

    expect(unlimited.map(({ status }) => status)).toEqual(Array(8).fill(200));
    expect(limited.map(({ status }) => status).sort()).toEqual([
      ...Array<number>(5).fill(200),
      ...Array<number>(3).fill(409),
    ]);
    const settled = await read(cart);
    // One line for each variant, each with every accepted unit; a version for every change.
    expect(settled.lines.map(({ quantity }) => quantity)).toEqual([8, 5]);
    expect(settled.version).toBe(1 + 8 + 5);
  });

  it('adds once when a request is sent again with its idempotency key', async () => {
    const mug = await product(100);
    const cart = await newCart();
    const headers = { [IDEMPOTENCY_KEY_HEADER]: randomUUID() };
    const send = () =>
      shop('POST', `/${cart.id}/lines`, {
        cart,
        headers,
        body: { variantId: mug.variantId, quantity: 1 },
      });

    await send();
    const again = await send();

    expect([again.status, again.headers.get(IDEMPOTENT_REPLAYED_HEADER)]).toEqual([200, 'true']);
    expect((await read(cart)).itemCount).toBe(1);
  });

  it('limits the changes of one cart', async () => {
    const cart = await newCart();
    const answers = await Promise.all(
      Array.from({ length: 40 }, () => shop('PATCH', `/${cart.id}`, { cart, body: { note: 'x' } })),
    );

    expect(answers.some(({ status }) => status === 429)).toBe(true);
    expect((await shop('GET', `/${cart.id}`, { cart })).status).toBe(200);
  });

  it('tells a new price and an archived product once, from live data', async () => {
    const mug = await product(1_000);
    const cart = await newCart({ lines: [{ variantId: mug.variantId, quantity: 2 }] });
    await system.query(
      'update tenant.product_variants set price_amount = 1200 where product_id = $1',
      [
        (() => {
          const id = decodeTypeId(ID_PREFIXES.product, mug.id);
          return id.ok ? id.value : null;
        })(),
      ],
    );

    const dearer = await read(cart);
    expect(dearer.totals.total.amount).toBe(2_400);
    expect(dearer.notices).toMatchObject([
      { code: 'price_changed', previousPrice: { amount: 1_000 }, price: { amount: 1_200 } },
    ]);
    expect((await read(cart)).notices).toEqual([]);

    await admin('PATCH', `/products/${mug.id}`, { status: 'archived' }, mug.version);
    const gone = await read(cart);
    expect(gone.lines[0]?.availability).toMatchObject({ available: false, reason: 'unavailable' });
    expect([gone.checkoutReady, gone.totals.total.amount]).toEqual([false, 0]);
    expect(gone.notices).toMatchObject([{ code: 'availability_changed' }]);
    expect((await read(cart)).notices).toEqual([]);
  });

  it('is cleaned up once expired, but not while it is paid for or once it was', async () => {
    const mug = await product(100);
    const carts = {
      expired: await newCart({ lines: [{ variantId: mug.variantId, quantity: 1 }] }),
      abandoned: await newCart(),
      longAbandoned: await newCart(),
      locked: await newCart(),
      completed: await newCart(),
      live: await newCart(),
    };
    const age = (cart: Cart, days: number, set = '') =>
      system.query(
        `update tenant.carts set expires_at = now() - make_interval(days => $2) ${set} where id = $1`,
        [uuidOf(cart), days],
      );
    await age(carts.expired, 1);
    await age(carts.abandoned, 1, ", email = 'ada@example.com'");
    await age(carts.longAbandoned, 61, ", email = 'ada@example.com'");
    await age(
      carts.locked,
      100,
      ", status = 'locked', locked_until = now(), checkout_snapshot = '{}'",
    );
    await age(carts.completed, 100, ", status = 'completed'");
    expect((await shop('GET', `/${carts.expired.id}`, { cart: carts.expired })).status).toBe(404);

    const units = harness.api.get(UnitOfWork, { strict: false });
    const cleanup = new CartCleanup({
      clock: systemClock,
      carts: cartRepositoryOf(units),
      lifetimeDays: 30,
    });
    const deleted = await units.run(
      { storeId: merchant.storeUuid, actor: { kind: 'system', task: 'test' } },
      () => cleanup.batch(),
    );

    expect(deleted).toBe(2);
    const { rows } = await system.query<{ id: string; status: string }>(
      'select id, status from tenant.carts where id = any($1)',
      [Object.values(carts).map(uuidOf)],
    );
    expect(new Map(rows.map(({ id, status }) => [id, status]))).toEqual(
      new Map([
        [uuidOf(carts.abandoned), 'expired'],
        [uuidOf(carts.locked), 'locked'],
        [uuidOf(carts.completed), 'completed'],
        [uuidOf(carts.live), 'active'],
      ]),
    );
  });
});
