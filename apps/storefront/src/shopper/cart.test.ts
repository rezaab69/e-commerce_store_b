// The cart's endpoints on a store's host (P4.2.4): the cookie that remembers a cart, who may change
// it, what a shopper reads of prices, stock and refusals, and what happens when a cart is gone.
import { type Cart, CART_TOKEN_HEADER, CUSTOMER_TOKEN_HEADER } from '@sb/contracts';
import { parseKeyRing } from '@sb/contracts/signed-token';
import { createFormatters } from '@sb/i18n';
import { type CartAnswer, parseCartAnswer } from '@sb/theme-sdk/runtime';
import { describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { createCartApi } from '../data/cart-api.ts';
import { createCustomerApi } from '../data/customer-api.ts';
import { translatorFor } from '../i18n.ts';
import { type CartAction, type CartRequestScope, cartResponse } from './cart.ts';
import { cartCookie, cartOfCookies, clearedCartCookie } from './cart-cookie.ts';
import { isSameOrigin } from './same-origin.ts';

type CartBody = z.output<typeof Cart>;
type LineBody = CartBody['lines'][number];

const NOW = new Date('2026-12-22T10:00:00.000Z');
const STORE = 'store_01jxq6fd1ve7t9w5a8m2b3c4d5';
const CART = 'cart_01jcz7m3k8e4rt5v6w7x8y9zab';
const TOKEN = 'a'.repeat(43);
const NEW_TOKEN = 'b'.repeat(43);
const VARIANT = 'var_01jcz7m3k8e4rt5v6w7x8y9zab';
const PRODUCT = 'prod_01jcz7m3k8e4rt5v6w7x8y9zab';
const LINE = 'cl_01jcz7m3k8e4rt5v6w7x8y9zab';
const LINE_2 = 'cl_01jcz7m3k8e4rt5v6w7x8y9zac';
const COOKIE = `sb_cart=${CART}.${TOKEN}`;

const usd = (amount: number) => ({ amount, currency: 'USD' });

function lineBody(changes: Partial<LineBody> = {}): LineBody {
  return {
    id: LINE,
    quantity: 2,
    properties: [{ name: 'Engraving', value: 'Ada' }],
    variantId: VARIANT,
    productHandle: 'paper-lantern',
    productTitle: 'Paper lantern',
    variantTitle: 'Large',
    sku: null,
    options: ['Large'],
    image: null,
    unitPrice: usd(2_400),
    compareAtPrice: null,
    subtotal: usd(4_800),
    discount: usd(0),
    total: usd(4_800),
    availability: { available: true, reason: null, quantityAvailable: null },
    isCustom: false,
    ...changes,
  };
}

function cartBody(changes: Partial<CartBody> = {}): CartBody {
  const lines = changes.lines ?? [lineBody()];
  return {
    id: CART,
    status: 'active',
    isPrepared: false,
    currency: 'USD',
    note: null,
    attributes: [],
    lines,
    itemCount: lines.reduce((sum, { quantity }) => sum + quantity, 0),
    totals: {
      subtotal: usd(4_800),
      discountTotal: usd(0),
      shippingTotal: null,
      taxTotal: usd(0),
      total: usd(4_800),
      taxesIncluded: false,
      calculationVersion: 1,
    },
    email: null,
    phone: '',
    shippingAddress: null,
    billingAddress: null,
    marketingOptIn: false,
    requiresShipping: true,
    shippingRate: null,
    discounts: [],
    automaticDiscounts: [],
    notices: [],
    checkoutReady: true,
    version: 2,
    updatedAt: '2026-12-22T10:00:00.000Z',
    expiresAt: '2027-01-21T10:00:00.000Z',
    ...changes,
  };
}

function problem(status: number, code: string, extra: object = {}): Response {
  return Response.json(
    {
      type: 'about:blank',
      title: code,
      status,
      code,
      detail: code,
      requestId: 'req_1',
      errors: [],
      meta: {},
      ...extra,
    },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
}

interface Call {
  readonly route: string;
  readonly token: string | null;
  readonly body: unknown;
}

interface AskOptions {
  readonly cookie?: string | null;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly previewToken?: string | null;
  readonly secure?: boolean;
  /** The live store's product `PRODUCT`, or why it cannot be read. */
  readonly product?: Awaited<ReturnType<CartRequestScope['product']>> | Error;
}

/** A shopper's request to the store, answered by the API as `answers` says, one after the other. */
async function ask(
  action: CartAction,
  answers: readonly (Response | Error)[],
  {
    cookie = null,
    body,
    headers = {},
    previewToken = null,
    secure = false,
    product = null,
  }: AskOptions = {},
) {
  const calls: Call[] = [];
  const waiting = [...answers];
  const failures: unknown[] = [];
  const api = {
    baseUrl: 'http://api.test',
    keys: parseKeyRing(`test:${'ab'.repeat(32)}`),
    storeId: STORE,
    clock: { now: () => NOW },
    fetch: ((input, init) => {
      const sent = new Headers(init?.headers);
      expect(sent.get('authorization')).toMatch(/^Bearer /);
      expect(init?.cache).toBe('no-store');
      calls.push({
        route: `${init?.method ?? ''} ${new URL(input instanceof Request ? input.url : input).pathname.replace('/storefront/v1/carts', '')}`,
        token: sent.get(CART_TOKEN_HEADER) ?? sent.get(CUSTOMER_TOKEN_HEADER),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      const next = waiting.shift();
      if (next === undefined) throw new Error('The API was asked more than expected');
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    }) satisfies typeof fetch,
  };
  const scope: CartRequestScope = {
    request: new Request(`http://lamps.stores.localhost/cart/${action}`, {
      method: action === 'read' ? 'GET' : 'POST',
      headers: {
        ...(cookie === null ? {} : { cookie }),
        ...(action === 'read'
          ? {}
          : { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }),
        ...headers,
      },
      ...(action === 'read'
        ? {}
        : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }),
    api: (cartToken) => createCartApi({ ...api, cartToken, shopperIp: null }),
    product: (id) => {
      if (product instanceof Error) return Promise.reject(product);
      return Promise.resolve(id === PRODUCT ? product : null);
    },
    customer: (customerToken) =>
      createCustomerApi({ ...api, customerToken, shopper: { ip: null, userAgent: null } }),
    currency: 'USD',
    text: {
      formatters: createFormatters({ locale: 'en', timeZone: 'UTC' }),
      t: translatorFor('en'),
      previewToken,
      lineMax: 9_999,
    },
    clock: { now: () => NOW },
    secure,
    onFailure: (error) => failures.push(error),
  };
  const response = await cartResponse(scope, action);
  const text = await response.text();
  const answer: CartAnswer | null = text === '' ? null : parseCartAnswer(JSON.parse(text));
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(waiting, 'answers the API was not asked for').toEqual([]);
  return { response, answer, calls, failures, cookies: response.headers.getSetCookie() };
}

const ADDITION = { variantId: VARIANT, quantity: 2 };

describe('the cart’s cookie', () => {
  const credential = { cartId: CART, token: TOKEN };

  it('is read back as it was set, and only as it was set', () => {
    const set = cartCookie(credential, {
      expiresAt: new Date(NOW.getTime() + 60_500),
      now: NOW,
      secure: true,
    });
    expect(set).toBe(
      `__Host-sb_cart=${CART}.${TOKEN}; Max-Age=60; Path=/; HttpOnly; SameSite=Lax; Secure`,
    );
    const pair = set.split(';')[0] ?? '';
    expect(cartOfCookies(`theme=dark; ${pair}; x=1`, true)).toEqual(credential);
    // Over HTTPS the unprefixed name, which a sibling host could plant, is not read.
    expect(cartOfCookies(COOKIE, true)).toBeNull();
    expect(cartOfCookies(COOKIE, false)).toEqual(credential);
  });

  it.each([
    null,
    '',
    'sb_cart=',
    'sb_cart=x.y',
    `sb_cart=${CART}`,
    `${COOKIE}.more`,
    `sb_cart=${CART}.short`,
  ])('is none when it is %s', (header) => {
    expect(cartOfCookies(header, false)).toBeNull();
  });

  it('is forgotten with the attributes it was set with', () => {
    expect(clearedCartCookie(false)).toBe('sb_cart=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax');
  });
});

describe('who may change a cart (security §6.3)', () => {
  it.each([
    [{ 'sec-fetch-site': 'same-origin' }, true],
    // Another store under the same domain is the same site.
    [{ 'sec-fetch-site': 'same-site', origin: 'http://a.test', host: 'a.test' }, false],
    [{ 'sec-fetch-site': 'cross-site' }, false],
    [{ 'sec-fetch-site': 'none' }, false],
    [{ origin: 'https://lamps.example:8443', host: 'Lamps.example:8443' }, true],
    [{ origin: 'https://evil.example', host: 'lamps.example' }, false],
    [{ origin: 'null', host: 'lamps.example' }, false],
    [{ host: 'lamps.example' }, false],
    [{}, false],
  ])('%j: %s', (headers, allowed) => {
    expect(isSameOrigin(new Headers(headers as Record<string, string>))).toBe(allowed);
  });

  it('is no other origin’s page: the API is not asked', async () => {
    const { response, calls } = await ask('add', [], {
      body: ADDITION,
      cookie: COOKIE,
      headers: { 'sec-fetch-site': 'same-site' },
    });
    expect(response.status).toBe(403);
    expect(calls).toEqual([]);
  });
});

describe('reading the cart', () => {
  it('answers an empty one without asking the API when the shopper has none', async () => {
    const { response, answer, cookies, calls } = await ask('read', []);
    expect(response.status).toBe(200);
    expect(answer?.cart).toMatchObject({ lines: [], total: '$0.00', announcement: 'No items' });
    expect(calls).toEqual([]);
    expect(cookies).toEqual([]);
  });

  it('answers it ready to show, and keeps the cookie as long as the cart', async () => {
    const image = {
      id: 'med_01jcz7m3k8e4rt5v6w7x8y9zab',
      url: 'https://img.example/full.webp',
      width: 1_000,
      height: 800,
      alt: 'A lantern',
      focalPoint: null,
      sizes: [{ width: 160, url: 'https://img.example/160.webp' }],
      placeholder: null,
    };
    const { answer, cookies, calls } = await ask(
      'read',
      [
        Response.json(
          cartBody({ lines: [lineBody({ image, compareAtPrice: usd(3_000) })], note: 'Hi' }),
        ),
      ],
      { cookie: COOKIE },
    );
    expect(calls).toEqual([{ route: `GET /${CART}`, token: TOKEN, body: undefined }]);
    expect(answer).toEqual({
      message: null,
      cart: {
        lines: [
          {
            id: LINE,
            title: 'Paper lantern',
            variant: 'Large',
            href: `/products/paper-lantern?variant=${VARIANT}`,
            image: {
              url: 'https://img.example/160.webp',
              alt: 'A lantern',
              width: 160,
              height: 128,
            },
            properties: [{ name: 'Engraving', value: 'Ada' }],
            quantity: 2,
            maxQuantity: 9_999,
            unitPrice: '$24.00',
            compareAtPrice: '$30.00',
            total: '$48.00',
            problem: null,
          },
        ],
        itemCount: 2,
        subtotal: '$48.00',
        discount: null,
        discountCodes: [],
        automaticDiscounts: [],
        taxesIncluded: false,
        isPrepared: false,
        total: '$48.00',
        note: 'Hi',
        checkoutReady: true,
        announcement: '2 items',
        notices: [],
      },
    });
    expect(cookies).toEqual([
      `sb_cart=${CART}.${TOKEN}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax`,
    ]);
  });

  it('says what cannot be bought, and what changed', async () => {
    const short = { available: false, reason: 'insufficient_stock' as const, quantityAvailable: 1 };
    const gone = { available: false, reason: 'unavailable' as const, quantityAvailable: null };
    const none = { ...short, quantityAvailable: 0 };
    const other = { id: LINE_2, productTitle: 'Oak lamp', options: [], productHandle: null };
    const { answer } = await ask(
      'read',
      [
        Response.json(
          cartBody({
            lines: [lineBody({ availability: short }), lineBody({ ...other, availability: gone })],
            notices: [
              { code: 'price_changed', lineId: LINE, previousPrice: usd(2_000), price: usd(2_400) },
              { code: 'availability_changed', lineId: LINE, availability: short },
              { code: 'availability_changed', lineId: LINE_2, availability: gone },
            ],
            totals: { ...cartBody().totals, discountTotal: usd(500) },
          }),
        ),
      ],
      { cookie: COOKIE, previewToken: 'tok' },
    );
    expect(answer?.cart?.discount).toBe('$5.00');
    expect(answer?.cart?.lines).toMatchObject([
      {
        href: `/products/paper-lantern?preview=tok&variant=${VARIANT}`,
        maxQuantity: 1,
        problem: 'Only 1 is available. Reduce the quantity to continue.',
      },
      {
        href: null,
        variant: null,
        maxQuantity: 0,
        problem: 'This product is no longer available. Remove it to continue.',
      },
    ]);
    expect(answer?.cart?.notices.map(({ text }) => text)).toEqual([
      'The price of Paper lantern changed from $20.00 to $24.00. Only 1 of Paper lantern is available now.',
      'Oak lamp is no longer available.',
    ]);

    const later = await ask(
      'read',
      [
        Response.json(
          cartBody({
            lines: [lineBody({ availability: none }), lineBody({ id: LINE_2 })],
            notices: [
              { code: 'availability_changed', lineId: LINE, availability: none },
              {
                code: 'availability_changed',
                lineId: LINE_2,
                availability: { available: true, reason: null, quantityAvailable: 4 },
              },
              // Of a line that is not there: nothing to say it of.
              {
                code: 'availability_changed',
                lineId: CART.replace('cart', 'cl').replace('zab', 'zad'),
                availability: gone,
              },
            ],
          }),
        ),
      ],
      { cookie: COOKIE },
    );
    expect(later.answer?.cart?.lines[0]?.problem).toBe('Sold out. Remove it to continue.');
    expect(later.answer?.cart?.notices.map(({ text }) => text)).toEqual([
      'Paper lantern has sold out.',
      'Paper lantern is available again.',
    ]);
  });

  it('forgets a cart that is gone, and one that was bought', async () => {
    for (const reply of [
      problem(404, 'not_found'),
      Response.json(cartBody({ status: 'completed' })),
    ]) {
      const { answer, cookies } = await ask('read', [reply], { cookie: COOKIE });
      expect(answer?.cart?.lines).toEqual([]);
      expect(cookies).toEqual([clearedCartCookie(false)]);
    }
  });

  it('answers 503 while the API is away, and keeps the cookie', async () => {
    for (const reply of [new TypeError('fetch failed'), problem(500, 'internal_error')]) {
      const { response, answer, cookies, failures } = await ask('read', [reply], {
        cookie: COOKIE,
      });
      expect(response.status).toBe(503);
      expect(answer?.cart).toBeNull();
      expect(cookies).toEqual([]);
      expect(failures).toHaveLength(1);
    }
  });
});

/** The API’s answer to a cart it made. */
const created = () => Response.json({ ...cartBody(), token: NEW_TOKEN }, { status: 201 });

describe('adding to the cart', () => {
  const newCookie = [
    `sb_cart=${CART}.${NEW_TOKEN}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax`,
  ];

  it('creates a cart with the line for a shopper without one', async () => {
    const { response, answer, calls, cookies } = await ask('add', [created()], { body: ADDITION });
    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { route: 'POST ', token: null, body: { lines: [{ ...ADDITION, properties: [] }] } },
    ]);
    expect(answer?.cart?.itemCount).toBe(2);
    expect(cookies).toEqual(newCookie);
    // The token is the cookie's alone: no script can read it.
    expect(JSON.stringify(answer)).not.toContain(NEW_TOKEN);
  });

  it('adds to the shopper’s cart', async () => {
    const { calls } = await ask('add', [Response.json(cartBody())], {
      body: { ...ADDITION, properties: [{ name: 'Engraving', value: 'Ada' }] },
      cookie: COOKIE,
    });
    expect(calls).toEqual([
      {
        route: `POST /${CART}/lines`,
        token: TOKEN,
        body: { ...ADDITION, properties: [{ name: 'Engraving', value: 'Ada' }] },
      },
    ]);
  });

  it('starts another cart when the shopper’s is gone or was bought', async () => {
    for (const reply of [problem(404, 'not_found'), problem(409, 'conflict')]) {
      const { answer, cookies } = await ask('add', [reply, created()], {
        body: ADDITION,
        cookie: COOKIE,
      });
      expect(answer).toMatchObject({ message: null, cart: { itemCount: 2 } });
      expect(cookies).toEqual(newCookie);
    }
  });

  it.each([
    [problem(409, 'insufficient_stock', { meta: { available: 3 } }), 'Only 3 are available.'],
    [problem(409, 'insufficient_stock'), 'This is sold out.'],
    [
      problem(422, 'validation_error', {
        errors: [{ path: 'variantId', code: 'unavailable', message: 'x' }],
      }),
      'This product is not available for sale.',
    ],
    [
      problem(422, 'validation_error', {
        errors: [{ path: 'lines', code: 'too_big', message: 'x' }],
      }),
      'The cart cannot hold that many.',
    ],
    [problem(422, 'validation_error'), 'The cart could not be changed. Please try again.'],
    [problem(409, 'cart_locked'), 'This cart is being paid for, so it cannot change now.'],
    [problem(429, 'rate_limited'), 'That was too quick. Please wait a moment and try again.'],
  ])('says why it was refused, with the cart as it is (%#)', async (refusal, message) => {
    const { response, answer } = await ask('add', [refusal, Response.json(cartBody())], {
      body: ADDITION,
      cookie: COOKIE,
    });
    expect(response.status).toBe(409);
    expect(answer).toMatchObject({ message, cart: { itemCount: 2 } });
  });

  it('says why to a shopper who has no cart yet', async () => {
    const { answer, cookies } = await ask('add', [problem(409, 'insufficient_stock')], {
      body: ADDITION,
    });
    expect(answer).toMatchObject({ message: 'This is sold out.', cart: { lines: [] } });
    expect(cookies).toEqual([]);
  });

  it('takes the product form without JavaScript on to the cart’s page', async () => {
    const form = {
      'content-type': 'application/x-www-form-urlencoded',
      'sec-fetch-site': 'same-origin',
    };
    const sent = await ask('add', [created()], {
      body: `id=${VARIANT}&quantity=2`,
      headers: form,
      previewToken: 'tok',
    });
    expect(sent.response.status).toBe(303);
    expect(sent.response.headers.get('location')).toBe('/cart?preview=tok');
    expect(sent.cookies).toEqual(newCookie);

    const without = await ask('add', [created()], { body: `id=${VARIANT}`, headers: form });
    expect(without.calls[0]?.body).toEqual({
      lines: [{ variantId: VARIANT, quantity: 1, properties: [] }],
    });
    const other = await ask('change', [], { body: 'lineId=x', headers: form });
    expect(other.response.status).toBe(415);
  });
});

describe('the product form sent before the page’s script ran', () => {
  const variant = (id: string, options: string[], available = true) => ({
    id,
    options,
    available,
  });
  const SOLD_OUT = VARIANT.replace(/.$/, 'b');
  const product = {
    handle: 'paper-lantern',
    variants: [
      variant(VARIANT.replace(/.$/, 'c'), ['S', 'Red']),
      variant(VARIANT, ['M', 'Red / Matt']),
      variant(SOLD_OUT, ['S', 'Blue'], false),
    ],
  };
  const send = (
    fields: Record<string, string>,
    answers: readonly Response[] = [],
    options: AskOptions = {},
  ) =>
    ask('add', answers, {
      body: new URLSearchParams({ product: PRODUCT, ...fields }).toString(),
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'sec-fetch-site': 'same-origin',
      },
      product,
      ...options,
    });
  const added = [{ variantId: VARIANT, quantity: 3, properties: [] }];

  it('adds the variant of the values picked, not the one shown first', async () => {
    const { response, calls } = await send(
      { 'option.0': 'M', 'option.1': 'Red / Matt', shown: SOLD_OUT, quantity: '3' },
      [created()],
    );
    expect(calls[0]?.body).toEqual({ lines: added });
    expect(response.headers.get('location')).toBe('/cart');
  });

  it('adds the variant shown where there is nothing to pick', async () => {
    const { calls } = await send({ shown: VARIANT, quantity: '3' }, [created()]);
    expect(calls[0]?.body).toEqual({ lines: added });
  });

  it('leads back to the product for what is sold out or does not exist', async () => {
    const soldOut = await send({ 'option.0': 'S', 'option.1': 'Blue' });
    expect(soldOut.response.status).toBe(303);
    expect(soldOut.response.headers.get('location')).toBe(
      `/products/paper-lantern?variant=${SOLD_OUT}`,
    );
    const missing = await send({ 'option.0': 'M', 'option.1': 'Blue' }, [], {
      previewToken: 'tok',
    });
    expect(missing.response.headers.get('location')).toBe('/products/paper-lantern?preview=tok');
    expect([...soldOut.calls, ...missing.calls]).toEqual([]);
  });

  it('goes to the cart when the product is gone or cannot be read', async () => {
    const picked = { 'option.0': 'S', 'option.1': 'Red' };
    const gone = await send(picked, [], { product: null });
    expect(gone.response.headers.get('location')).toBe('/cart');
    const failed = await send(picked, [], { product: new Error('away') });
    expect(failed.response.headers.get('location')).toBe('/cart');
    expect(failed.failures).toHaveLength(1);
  });
});

describe('changing the cart', () => {
  it('changes a quantity, removes a line, and keeps a note', async () => {
    const reply = () => [Response.json(cartBody())];
    const changed = await ask('change', reply(), {
      body: { lineId: LINE, quantity: 5 },
      cookie: COOKIE,
    });
    const removed = await ask('change', reply(), {
      body: { lineId: LINE, quantity: 0 },
      cookie: COOKIE,
    });
    const noted = await ask('note', reply(), { body: { note: 'Ring twice' }, cookie: COOKIE });
    const cleared = await ask('note', reply(), { body: { note: ' ' }, cookie: COOKIE });
    expect([changed, removed, noted, cleared].flatMap(({ calls }) => calls)).toEqual([
      { route: `PATCH /${CART}/lines/${LINE}`, token: TOKEN, body: { quantity: 5 } },
      { route: `DELETE /${CART}/lines/${LINE}`, token: TOKEN, body: undefined },
      { route: `PATCH /${CART}`, token: TOKEN, body: { note: 'Ring twice' } },
      { route: `PATCH /${CART}`, token: TOKEN, body: { note: null } },
    ]);
  });

  it('answers the cart as it is when the line was removed elsewhere', async () => {
    const { answer, response } = await ask(
      'change',
      [problem(404, 'not_found'), Response.json(cartBody())],
      { body: { lineId: LINE_2, quantity: 1 }, cookie: COOKIE },
    );
    expect(response.status).toBe(200);
    expect(answer).toMatchObject({ message: null, cart: { itemCount: 2 } });
  });

  it('answers an empty cart to a shopper who has none', async () => {
    for (const [action, body] of [
      ['change', { lineId: LINE, quantity: 1 }],
      ['note', { note: 'x' }],
    ] as const) {
      const { answer, calls } = await ask(action, [], { body });
      expect(answer?.cart?.lines).toEqual([]);
      expect(calls).toEqual([]);
    }
  });

  it.each([
    ['add', { variantId: 'x', quantity: 1 }],
    ['add', { ...ADDITION, quantity: 0 }],
    ['change', { lineId: LINE }],
    ['change', { lineId: LINE, quantity: 10_000 }],
    ['note', { note: 'x'.repeat(5_001) }],
    ['note', 'not json'],
    ['discount', { code: ' ', applied: true }],
    ['discount', { code: 'x'.repeat(51), applied: true }],
    ['discount', { code: 'TEN' }],
  ] as const)('refuses %s with %j without asking the API', async (action, body) => {
    expect((await ask(action, [], { body, cookie: COOKIE })).response.status).toBe(400);
  });

  it('refuses a body that is too long', async () => {
    const { response } = await ask('note', [], { body: { note: 'x'.repeat(70_000) } });
    expect(response.status).toBe(413);
  });
});

describe('a discount code on the cart (P4.5.4)', () => {
  const discount = (changes: Partial<CartBody['discounts'][number]> = {}) => ({
    code: 'TEN-OFF',
    title: 'Summer',
    kind: 'percentage' as const,
    applicable: true,
    reason: null,
    minimumSubtotal: null,
    minimumQuantity: null,
    amount: usd(480),
    ...changes,
  });

  it('is applied and removed, and shown with what it does', async () => {
    const applied = await ask(
      'discount',
      [
        Response.json(
          cartBody({
            discounts: [
              discount(),
              discount({ code: 'SHIP', title: '', kind: 'free_shipping', amount: usd(0) }),
            ],
            automaticDiscounts: [{ title: 'Two for one', kind: 'buy_x_get_y', amount: usd(200) }],
          }),
        ),
      ],
      { body: { code: ' ten-off ', applied: true }, cookie: COOKIE },
    );
    expect(applied.answer?.cart?.discountCodes).toEqual([
      { code: 'TEN-OFF', title: 'Summer', effect: '$4.80 off', problem: null },
      { code: 'SHIP', title: null, effect: 'Free shipping at checkout', problem: null },
    ]);
    expect(applied.answer?.cart?.automaticDiscounts).toEqual([
      { title: 'Two for one', effect: '$2.00 off' },
    ]);
    const removed = await ask('discount', [Response.json(cartBody())], {
      body: { code: 'TEN-OFF', applied: false },
      cookie: COOKIE,
    });
    expect([...applied.calls, ...removed.calls]).toEqual([
      { route: `POST /${CART}/discount-codes`, token: TOKEN, body: { code: 'ten-off' } },
      { route: `DELETE /${CART}/discount-codes/TEN-OFF`, token: TOKEN, body: undefined },
    ]);
  });

  const REASONS = [
    ['not_found', 'This code is not valid. Check its spelling.'],
    ['not_active', 'This code cannot be used at the moment.'],
    ['not_started', 'This code cannot be used yet.'],
    ['expired', 'This code has expired.'],
    ['usage_limit_reached', 'This code has been used up.'],
    ['customer_limit_reached', 'You have used this code as often as it allows.'],
    ['no_eligible_items', 'This code does not apply to anything in your cart.'],
    ['minimum_subtotal', 'This code needs an order of at least $50.00.'],
    ['minimum_quantity', 'This code needs at least 3 items in the cart.'],
    ['sign_in_needed', 'This code is for certain customers. Sign in to use it.'],
    ['not_eligible', 'This code is for other customers.'],
    ['items_missing', 'Add everything this offer needs to your cart to use this code.'],
    ['not_combinable', 'This code does not combine with the discount you have.'],
    [
      'better_discount',
      'Your cart already has a better discount, which this code does not combine with.',
    ],
  ] as const;

  it.each(REASONS)('that does not apply says so: %s', async (reason, message) => {
    const meta = { reason, minimumAmount: 5_000, minimumQuantity: 3 };
    const refused = await ask(
      'discount',
      [problem(422, 'discount_not_applicable', { meta }), Response.json(cartBody())],
      { body: { code: 'TEN', applied: true }, cookie: COOKIE },
    );
    expect(refused.response.status).toBe(409);
    expect(refused.answer).toMatchObject({ message, cart: { itemCount: 2 } });

    // The same of one that the cart has and that no longer applies.
    const held = discount({
      applicable: false,
      reason,
      minimumSubtotal: usd(5_000),
      minimumQuantity: 3,
      amount: usd(0),
    });
    const { answer } = await ask('read', [Response.json(cartBody({ discounts: [held] }))], {
      cookie: COOKIE,
    });
    expect(answer?.cart?.discountCodes).toEqual([
      { code: 'TEN-OFF', title: 'Summer', effect: null, problem: message },
    ]);
  });

  it.each([
    {},
    { reason: 'later' },
    { reason: 'minimum_subtotal' },
    { reason: 'minimum_quantity' },
  ])('is refused in general words when the answer is incomplete (%j)', async (meta) => {
    const { answer } = await ask(
      'discount',
      [problem(422, 'discount_not_applicable', { meta }), Response.json(cartBody())],
      { body: { code: 'TEN', applied: true }, cookie: COOKIE },
    );
    expect(answer?.message).toBe('This code does not apply to your cart.');
  });
});

describe('the cart of a signed-in shopper (P4.3.5; CRT-004)', () => {
  const SESSION = 'c'.repeat(43);
  const signedIn = `sb_customer=${SESSION}`;
  const claimed = (changes: Partial<CartBody> = {}) =>
    Response.json({ ...cartBody(changes), token: NEW_TOKEN });
  const claiming = (cart: object | null) => ({
    route: 'POST /claim',
    token: SESSION,
    body: { cart },
  });
  const newCookie = [
    `sb_cart=${CART}.${NEW_TOKEN}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax`,
  ];

  it('follows them to a device that has none', async () => {
    const { answer, calls, cookies } = await ask('read', [claimed()], { cookie: signedIn });
    expect(calls).toEqual([claiming(null)]);
    expect(answer?.cart?.itemCount).toBe(2);
    expect(cookies).toEqual(newCookie);
    expect(JSON.stringify(answer)).not.toContain(NEW_TOKEN);
  });

  it('is claimed again once another device took it over, for reads and changes', async () => {
    const cookie = `${COOKIE}; ${signedIn}`;
    const read = await ask('read', [problem(404, 'not_found'), claimed()], { cookie });
    expect(read.calls.map(({ route }) => route)).toEqual([`GET /${CART}`, 'POST /claim']);
    expect(read.cookies).toEqual(newCookie);

    const changed = await ask(
      'change',
      [problem(404, 'not_found'), claimed(), Response.json(cartBody())],
      { body: { lineId: LINE, quantity: 5 }, cookie },
    );
    const line = { route: `PATCH /${CART}/lines/${LINE}`, body: { quantity: 5 } };
    expect(changed.calls).toEqual([
      { ...line, token: TOKEN },
      claiming(null),
      { ...line, token: NEW_TOKEN },
    ]);
    expect(changed.answer?.message).toBeNull();
    expect(changed.cookies).toEqual(newCookie);
  });

  it('takes what is added on a device without one, and is started there when there is none', async () => {
    const added = await ask('add', [claimed(), Response.json(cartBody())], {
      body: ADDITION,
      cookie: signedIn,
    });
    expect(added.calls.map(({ route }) => route)).toEqual(['POST /claim', `POST /${CART}/lines`]);

    const other = 'd'.repeat(43);
    const created = () => Response.json({ ...cartBody(), token: other }, { status: 201 });
    const started = await ask('add', [problem(404, 'not_found'), created(), claimed()], {
      body: ADDITION,
      cookie: signedIn,
    });
    expect(started.calls.map(({ route }) => route)).toEqual([
      'POST /claim',
      'POST ',
      'POST /claim',
    ]);
    expect(started.calls[2]).toEqual(claiming({ id: CART, token: other }));
    expect(started.cookies).toEqual(newCookie);

    // Claiming failed: the cart is still theirs on this device.
    const kept = await ask(
      'add',
      [problem(404, 'not_found'), created(), problem(500, 'internal_error')],
      { body: ADDITION, cookie: signedIn },
    );
    expect(kept.response.status).toBe(200);
    expect(kept.failures).toHaveLength(1);
    expect(kept.cookies[0]).toContain(other);
  });

  it('is none when the session has ended', async () => {
    const { answer, response } = await ask('read', [problem(401, 'unauthenticated')], {
      cookie: signedIn,
    });
    expect(response.status).toBe(200);
    expect(answer?.cart?.lines).toEqual([]);
  });
});

it('gives up on an API that does not answer', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  await ask('read', [Response.json(cartBody())], { cookie: COOKIE });
  expect(timeout).toHaveBeenCalledWith(10_000);
  timeout.mockRestore();
});
