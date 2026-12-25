// A shopper's account on a store's host (P4-WP3): signing in with a code, the session's cookie, who
// may post a form, the pages and what they refuse, and that nothing a shopper wrote is markup.
import { createHash } from 'node:crypto';

import { CUSTOMER_TOKEN_HEADER, SHOPPER_IP_HEADER } from '@sb/contracts';
import { parseKeyRing } from '@sb/contracts/signed-token';
import { createFormatters } from '@sb/i18n';
import { describe, expect, it } from 'vitest';

import { createCustomerApi } from '../data/customer-api.ts';
import { translatorFor } from '../i18n.ts';
import { accountResponse } from './account.ts';
import type { AddressBody, ProfileBody } from './account-pages.ts';
import { shopperIp } from './shopper-ip.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const SESSION = 'a'.repeat(43);
const COOKIE = `sb_customer=${SESSION}`;
const CART = 'cart_01jcz7m3k8e4rt5v6w7x8y9zab';
const CART_TOKEN = 'b'.repeat(43);
const ADDRESS = 'addr_01jcz7m3k8e4rt5v6w7x8y9zab';
const CLEARED = 'sb_customer=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax';
const CART_CLEARED = 'sb_cart=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax';

const PROFILE: ProfileBody = {
  id: 'cus_01jcz7m3k8e4rt5v6w7x8y9zab',
  email: 'ada@example.test',
  firstName: 'Ada',
  lastName: '"><script>alert(1)</script>',
  phone: '+44 20 7946 0000',
  marketing: { accepted: true, changedAt: NOW.toISOString(), source: 'account' },
};

const HOME: AddressBody = {
  id: ADDRESS,
  firstName: 'Ada',
  lastName: 'Byron',
  company: '',
  address1: '12 St James’s Square',
  address2: '',
  city: 'London',
  regionCode: '',
  postalCode: 'SW1Y 4JH',
  countryCode: 'GB',
  phone: '',
  isDefault: true,
};

function problem(status: number, code: string, errors: readonly object[] = []): Response {
  return Response.json(
    {
      type: 'about:blank',
      title: code,
      status,
      code,
      detail: code,
      requestId: 'r',
      errors,
      meta: {},
    },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
}

const empty = (status: number) => new Response(null, { status });
const profile = () => Response.json(PROFILE);
const ORDER = {
  name: '#1002',
  statusToken: 'c'.repeat(43),
  placedAt: '2026-12-21T23:30:00.000Z',
  status: 'open',
  financialStatus: 'paid',
  fulfillmentStatus: 'unfulfilled',
  deliveryMethod: 'shipping',
  total: { amount: 5_250, currency: 'EUR' },
};
const orders = (data: readonly object[] = [], nextCursor: string | null = null) =>
  Response.json({ data, page: { nextCursor, hasMore: nextCursor !== null } });
const addresses = (...data: AddressBody[]) => Response.json({ data });

interface AskOptions {
  readonly cookie?: string;
  /** Posted as a form; a page is asked for without one. */
  readonly form?: Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
}

/** A request to `/account…`, answered by the API as `answers` says, one after the other. */
async function ask(
  address: string,
  answers: readonly (Response | Error)[] = [],
  { cookie, form, headers = {} }: AskOptions = {},
) {
  const calls: { route: string; token: string | null; ip: string | null; body: unknown }[] = [];
  const waiting = [...answers];
  const failures: unknown[] = [];
  const url = new URL(`http://lamps.stores.localhost${address}`);
  const response = await accountResponse({
    request: new Request(url, {
      headers: {
        ...(cookie === undefined ? {} : { cookie }),
        ...(form === undefined
          ? {}
          : {
              'content-type': 'application/x-www-form-urlencoded',
              'sec-fetch-site': 'same-origin',
            }),
        ...headers,
      },
      ...(form === undefined ? {} : { method: 'POST', body: new URLSearchParams(form).toString() }),
    }),
    path: url.pathname.split('/').slice(2),
    api: (customerToken) =>
      createCustomerApi({
        baseUrl: 'http://api.test',
        keys: parseKeyRing(`test:${'ab'.repeat(32)}`),
        storeId: 'store_01jxq6fd1ve7t9w5a8m2b3c4d5',
        customerToken,
        shopper: { ip: '203.0.113.7', userAgent: 'Browser/1' },
        clock: { now: () => NOW },
        fetch: (input, init) => {
          const sent = new Headers(init?.headers);
          expect(sent.get('authorization')).toMatch(/^Bearer /);
          expect(sent.get('user-agent')).toBe('Browser/1');
          expect(init?.cache).toBe('no-store');
          calls.push({
            route: `${init?.method ?? ''} ${new URL(input instanceof Request ? input.url : input).pathname.replace('/storefront/v1', '')}`,
            token: sent.get(CUSTOMER_TOKEN_HEADER),
            ip: sent.get(SHOPPER_IP_HEADER),
            body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
          });
          const next = waiting.shift();
          if (next === undefined) throw new Error('The API was asked more than expected');
          return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
        },
      }),
    look: {
      storeName: 'Lamps <& Co>',
      policies: [],
      countryCode: 'GB',
      locale: 'en',
      t: translatorFor('en'),
      formatters: createFormatters({ locale: 'en', timeZone: 'Europe/Berlin' }),
      variables: { '--sb-color-accent': '#123456' },
      fontFaces: '@font-face{font-family:"inter"}',
    },
    clock: { now: () => NOW },
    secure: false,
    onFailure: (error) => failures.push(error),
  });
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(waiting, 'answers the API was not asked for').toEqual([]);
  return {
    status: response.status,
    location: response.headers.get('location'),
    cookies: response.headers.getSetCookie(),
    headers: response.headers,
    body: await response.text(),
    calls,
    failures,
  };
}

describe('the account’s pages', () => {
  it('run no script, and allow their one stylesheet by its hash', async () => {
    const { headers, body } = await ask('/account/sign-in');
    const style = /<style>([\s\S]*)<\/style>/.exec(body)?.[1] ?? '';
    const hash = createHash('sha256').update(style).digest('base64');
    expect(headers.get('content-security-policy')).toBe(
      `default-src 'none'; style-src 'sha256-${hash}'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    );
    expect(style).toContain('--sb-color-accent:#123456');
    expect(style).toContain('@font-face{font-family:"inter"}');
    expect(body).not.toMatch(/<script|\sstyle=|\son\w+=/);
    expect(body).toContain('Lamps &lt;&amp; Co&gt;');
    expect(headers.get('x-robots-tag')).toBe('noindex');
  });

  it('lay out by logical properties only (NFR-I18N-02)', async () => {
    const { body } = await ask('/account/sign-in');
    expect(body).not.toMatch(/(?:margin|padding|border)-(?:left|right)|[;{](?:left|right):/);
  });

  it('show what a shopper wrote as text', async () => {
    const { body } = await ask('/account/profile', [profile()], { cookie: COOKIE });
    expect(body).toContain('value="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
    expect(body).not.toContain('<script');
  });

  it('ask a shopper without a session to sign in', async () => {
    for (const path of ['', '/profile', '/addresses', `/addresses/${ADDRESS}`]) {
      const { status, location, calls } = await ask(`/account${path}`);
      expect([status, location, calls]).toEqual([303, '/account/sign-in', []]);
    }
  });

  it('forget a session that ended, or that is another store’s', async () => {
    const { status, location, cookies } = await ask('/account', [problem(401, 'unauthenticated')], {
      cookie: COOKIE,
    });
    expect([status, location]).toEqual([303, '/account/sign-in']);
    expect(cookies).toEqual([CLEARED]);
  });

  it('go home when the store turned accounts off, and say when the platform fails', async () => {
    const off = await ask('/account', [problem(403, 'forbidden')], { cookie: COOKIE });
    expect([off.status, off.location]).toEqual([303, '/']);
    const failed = await ask('/account', [new TypeError('fetch failed')], { cookie: COOKIE });
    expect(failed.status).toBe(503);
    expect(failed.body).toContain('Your account cannot be shown right now');
    expect(failed.failures).toHaveLength(1);
    expect(failed.cookies).toEqual([]);
  });

  it('answer 404 for an address that is none', async () => {
    for (const path of ['/nothing', '/profile/more', '/addresses/a/b', '/addresses/not-an-id']) {
      const { status, body } = await ask(`/account${path}`, [], { cookie: COOKIE });
      expect(status, path).toBe(404);
      expect(body).toContain('This page does not exist');
    }
    const gone = await ask(`/account/addresses/${ADDRESS}`, [addresses()], { cookie: COOKIE });
    expect(gone.status).toBe(404);
    const form = await ask('/account/addresses', [], { cookie: COOKIE, form: {} });
    expect(form.status).toBe(404);
  });
});

describe('who may post a form (security §6.3)', () => {
  it('is a page of the store itself, with a form of its own size and type', async () => {
    const form = { email: 'ada@example.test' };
    const sibling = await ask('/account/sign-in', [], {
      form,
      headers: { 'sec-fetch-site': 'same-site' },
    });
    expect([sibling.status, sibling.calls]).toEqual([403, []]);
    const json = await ask('/account/sign-in', [], {
      form,
      headers: { 'content-type': 'application/json' },
    });
    expect(json.status).toBe(415);
    const long = await ask('/account/sign-in', [], { form: { email: 'x'.repeat(20_000) } });
    expect(long.status).toBe(413);
  });
});

describe('signing in with a code (IDN-013)', () => {
  const email = 'Ada@Example.test';

  it('asks for one, naming the shopper’s address to the API', async () => {
    const { status, body, calls } = await ask('/account/sign-in', [empty(202)], {
      form: { email },
    });
    expect(status).toBe(200);
    expect(calls).toMatchObject([
      { route: 'POST /customers/auth/code', token: null, ip: '203.0.113.7' },
    ]);
    expect(body).toContain('autocomplete="one-time-code"');
    expect(body).toContain('a six-digit code is on its way');
  });

  it('says when the email is none, and when there were too many', async () => {
    const wrong = await ask('/account/sign-in', [], { form: { email: 'ada' } });
    expect(wrong.status).toBe(422);
    expect(wrong.body).toContain('value="ada"');
    expect(wrong.body).toContain('aria-describedby="email-error"');
    const often = await ask('/account/sign-in', [problem(429, 'rate_limited')], {
      form: { email },
    });
    expect(often.status).toBe(429);
    expect(often.body).toContain('Too many attempts');
  });

  const session = () =>
    Response.json({ token: SESSION, expiresAt: '2027-01-21T10:00:00.000Z', customer: PROFILE });
  const cart = () =>
    Response.json({
      id: CART,
      token: CART_TOKEN,
      status: 'active',
      currency: 'USD',
      note: null,
      attributes: [],
      lines: [],
      itemCount: 0,
      totals: {
        subtotal: { amount: 0, currency: 'USD' },
        discountTotal: { amount: 0, currency: 'USD' },
        shippingTotal: null,
        taxTotal: { amount: 0, currency: 'USD' },
        total: { amount: 0, currency: 'USD' },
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
      checkoutReady: false,
      version: 2,
      updatedAt: '2026-12-22T10:00:00.000Z',
      expiresAt: '2027-01-21T10:00:00.000Z',
    });
  const SET = `sb_customer=${SESSION}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax`;

  it('keeps the session in a cookie, and claims the cart of this device', async () => {
    const old = 'd'.repeat(43);
    const { status, location, cookies, calls, body } = await ask(
      '/account/verify',
      [session(), cart()],
      { form: { email, code: ' 012 345' }, cookie: `sb_cart=${CART}.${old}` },
    );
    expect([status, location, body]).toEqual([303, '/account', '']);
    expect(calls[0]?.body).toMatchObject({ code: '012345' });
    expect(calls[1]).toMatchObject({
      route: 'POST /carts/claim',
      token: SESSION,
      body: { cart: { id: CART, token: old } },
    });
    expect(cookies).toEqual([
      SET,
      `sb_cart=${CART}.${CART_TOKEN}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax`,
    ]);
  });

  it('succeeds without a cart, or when claiming one fails', async () => {
    for (const [reply, failed] of [
      [problem(404, 'not_found'), 0],
      [problem(500, 'internal_error'), 1],
    ] as const) {
      const { location, cookies, failures } = await ask('/account/verify', [session(), reply], {
        form: { email, code: '012345' },
      });
      expect([location, cookies]).toEqual(['/account', [SET]]);
      expect(failures).toHaveLength(failed);
    }
  });

  it('gives every refusal of a code the same words', async () => {
    const refusal = 'This code is wrong or has expired.';
    const short = await ask('/account/verify', [], { form: { email, code: '12' } });
    const wrong = await ask('/account/verify', [problem(422, 'validation_error')], {
      form: { email, code: '000000' },
    });
    for (const { status, body, cookies } of [short, wrong]) {
      expect(status).toBe(422);
      expect(body).toContain(refusal);
      expect(cookies).toEqual([]);
    }
    const often = await ask('/account/verify', [problem(429, 'rate_limited')], {
      form: { email, code: '000000' },
    });
    expect(often.status).toBe(429);
  });

  it('has nothing to show at its other addresses', async () => {
    expect((await ask('/account/verify')).location).toBe('/account/sign-in');
    expect((await ask('/account/sign-out')).location).toBe('/account');
    expect((await ask('/account/sign-in', [], { cookie: COOKIE })).location).toBe('/account');
  });
});

describe('signing out', () => {
  it('ends the session and forgets the cart on this device', async () => {
    for (const reply of [empty(204), problem(401, 'unauthenticated')]) {
      const { location, cookies, calls } = await ask('/account/sign-out', [reply], {
        form: {},
        cookie: COOKIE,
      });
      expect(calls).toMatchObject([{ route: 'POST /customers/auth/logout', token: SESSION }]);
      expect([location, cookies]).toEqual(['/', [CLEARED, CART_CLEARED]]);
    }
    expect((await ask('/account/sign-out', [], { form: {} })).location).toBe('/');
  });

  it('does not claim to have ended a session it could not', async () => {
    const { status, cookies } = await ask('/account/sign-out', [problem(500, 'internal_error')], {
      form: {},
      cookie: COOKIE,
    });
    expect([status, cookies]).toEqual([503, []]);
  });
});

describe('orders and profile', () => {
  it('say who is signed in, and that there are no orders yet', async () => {
    const { body } = await ask('/account', [profile(), orders()], { cookie: COOKIE });
    expect(body).toContain('Signed in as ada@example.test');
    expect(body).toContain('You have no orders yet.');
    expect(body).toContain('href="/account" aria-current="page"');
  });

  it('list the orders, each leading to its page, by the store’s clock (SFR-009)', async () => {
    const cancelled = { ...ORDER, name: '#1001', status: 'cancelled', financialStatus: 'voided' };
    const answers = [profile(), orders([ORDER, cancelled], 'next+page')];
    const { body, calls } = await ask('/account', answers, { cookie: COOKIE });

    expect(calls.map(({ route }) => route)).toEqual([
      'GET /customers/me',
      'GET /customers/me/orders',
    ]);
    expect(body).toContain(`href="/orders/${ORDER.statusToken}">Order #1002</a>`);
    expect(body).toContain('December 22, 2026 · €52.50');
    expect(body).toContain('Paid · Being prepared');
    expect(body).toContain('Cancelled</p>');
    expect(body.match(/Being prepared/g)).toHaveLength(1);
    expect(body).toContain('href="/account?after=next%2Bpage"');
    expect(body).not.toContain('You have no orders yet.');
  });

  it('start again at the newest order from an address nobody was given', async () => {
    const refused = [profile(), problem(422, 'validation_failed')];
    const { location } = await ask('/account?after=made-up', refused, { cookie: COOKIE });
    expect(location).toBe('/account');
  });

  it('save the profile, an unchecked box as a withdrawal', async () => {
    const form = { firstName: 'Ada', lastName: 'Byron', phone: '' };
    const { location, calls } = await ask('/account/profile', [profile()], {
      form,
      cookie: COOKIE,
    });
    expect(calls[0]?.body).toEqual({ ...form, acceptsMarketing: false });
    expect(location).toBe('/account/profile?done=saved');
    const saved = await ask('/account/profile?done=saved', [profile()], { cookie: COOKIE });
    expect(saved.body).toContain('Your changes were saved.');
    const made = await ask('/account/profile?done=toString', [profile()], { cookie: COOKIE });
    expect(made.body).not.toContain('role="status"');
  });

  it('show a refused form again with the shopper’s words', async () => {
    const { status, body } = await ask('/account/profile', [profile()], {
      form: { firstName: 'Augusta', lastName: '', phone: 'call me', acceptsMarketing: 'on' },
      cookie: COOKIE,
    });
    expect(status).toBe(422);
    expect(body).toContain('value="Augusta"');
    expect(body).toContain('Use digits, spaces');
    expect(body).toMatch(/name="acceptsMarketing" checked/);
  });
});

describe('addresses', () => {
  const fields = Object.fromEntries(
    Object.entries(HOME).flatMap(([name, value]) =>
      name === 'id' || typeof value !== 'string' ? [] : [[name, value]],
    ),
  );

  it('list them with the country’s name, or say there are none', async () => {
    const { body } = await ask('/account/addresses?done=address', [addresses(HOME)], {
      cookie: COOKIE,
    });
    expect(body).toContain(
      '<bdi>Ada Byron</bdi><br><bdi>12 St James’s Square</bdi><br><bdi>London</bdi><br><bdi>SW1Y 4JH</bdi><br><bdi>United Kingdom</bdi><br>',
    );
    expect(body).toContain('Default address');
    expect(body).toContain('The address was saved.');
    const none = await ask('/account/addresses', [addresses()], { cookie: COOKIE });
    expect(none.body).toContain('You have no saved addresses.');
  });

  it('add one', async () => {
    const { body } = await ask('/account/addresses/new', [], { cookie: COOKIE });
    expect(body).toContain('<option value="GB" selected>United Kingdom</option>');
    expect(body).toContain('Town or city');
    expect(body).not.toContain('name="regionCode"');
    expect(body).not.toContain('Delete');
    const { location, calls } = await ask(
      '/account/addresses/new',
      [Response.json(HOME, { status: 201 })],
      { form: { ...fields, isDefault: 'on' }, cookie: COOKIE },
    );
    expect(calls[0]?.body).toEqual({ ...fields, isDefault: true });
    expect(location).toBe('/account/addresses?done=address');
  });

  it('have the fields of the country chosen, in its order (CHK-003)', async () => {
    const { body } = await ask('/account/addresses/new?country=US', [], { cookie: COOKIE });
    expect(body).toContain('<input type="hidden" name="countryCode" value="US">');
    expect(body).toContain('<option value="CA">California</option>');
    expect(body).toMatch(/City<\/label>[\s\S]*State<\/label>[\s\S]*ZIP code<\/label>/);
    const kept = await ask(`/account/addresses/${ADDRESS}?country=DE`, [addresses(HOME)], {
      cookie: COOKIE,
    });
    expect(kept.body).toContain('value="12 St James’s Square"');
    expect(kept.body).toContain('name="countryCode" value="DE"');

    const wrong = await ask('/account/addresses/new', [], {
      form: { ...fields, countryCode: 'US', regionCode: 'XX', postalCode: '1' },
      cookie: COOKIE,
    });
    expect(wrong.status).toBe(422);
    expect(wrong.calls).toEqual([]);
    expect(wrong.body).toContain('id="regionCode-error">Choose one of the list.');
    expect(wrong.body).toContain('Use one like 95014.');
  });

  it('change and delete one', async () => {
    const path = `/account/addresses/${ADDRESS}`;
    const { body } = await ask(path, [addresses(HOME)], { cookie: COOKIE });
    expect(body).toContain('<option value="GB" selected>');
    const changed = await ask(path, [addresses(HOME), Response.json(HOME)], {
      form: { ...fields, city: 'Bath' },
      cookie: COOKIE,
    });
    expect(changed.calls[1]).toMatchObject({
      route: `PATCH /customers/me/addresses/${ADDRESS}`,
      body: { ...fields, city: 'Bath' },
    });
    const deleted = await ask(path, [addresses(HOME), empty(204)], {
      form: { intent: 'delete' },
      cookie: COOKIE,
    });
    expect(deleted.calls[1]?.route).toBe(`DELETE /customers/me/addresses/${ADDRESS}`);
    expect(deleted.location).toBe('/account/addresses?done=deleted');
    const gone = await ask(path, [addresses(HOME), problem(404, 'not_found')], {
      form: { intent: 'delete' },
      cookie: COOKIE,
    });
    expect(gone.status).toBe(404);
  });

  it('say what is missing, what the API refuses, and when there are too many', async () => {
    const missing = await ask('/account/addresses/new', [], {
      form: { ...fields, address1: ' ', city: '' },
      cookie: COOKIE,
    });
    expect(missing.status).toBe(422);
    expect(missing.body.match(/Fill in this field\./g)).toHaveLength(2);
    const refused = await ask(
      '/account/addresses/new',
      [
        problem(422, 'validation_error', [
          { path: 'postalCode', code: 'invalid_postal_code', message: 'x' },
        ]),
      ],
      { form: fields, cookie: COOKIE },
    );
    expect(refused.body).toContain('id="postalCode-error">This does not match the country.');
    const full = await ask(
      '/account/addresses/new',
      [problem(422, 'validation_error', [{ path: '', code: 'too_many', message: 'x' }])],
      { form: fields, cookie: COOKIE },
    );
    expect(full.body).toContain('You cannot save more addresses.');
    const failed = await ask('/account/addresses/new', [problem(500, 'internal_error')], {
      form: fields,
      cookie: COOKIE,
    });
    expect(failed.status).toBe(503);
  });
});

describe('the shopper’s own address', () => {
  const from = (chain: string) => new Headers({ 'x-forwarded-for': chain });

  it('is what the deployment’s outermost proxy saw, never what a client wrote', () => {
    expect(shopperIp(from('198.51.100.1, 203.0.113.7'), 1)).toBe('203.0.113.7');
    expect(shopperIp(from('198.51.100.1, 2001:db8::7, 10.0.0.2'), 2)).toBe('2001:db8::7');
  });

  it('is unknown without a proxy, or when none wrote it', () => {
    expect(shopperIp(from('203.0.113.7'), 0)).toBeNull();
    expect(shopperIp(from('203.0.113.7'), 2)).toBeNull();
    expect(shopperIp(from('unknown'), 1)).toBeNull();
    expect(shopperIp(new Headers(), 1)).toBeNull();
  });
});
