import type { PutBucketCorsCommand } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';

import { SEARCH_KEY, searchKeyValue } from '../search.ts';
import { checkRelease, prepare } from './check.ts';
import type { DeployedEnv } from './env.ts';
import { ensureCheckStore, purchase } from './purchase.ts';

const settings: DeployedEnv = {
  PLATFORM_DOMAIN: 'staging.example.com',
  STORES_DOMAIN: 'stores.example.net',
  MEILISEARCH_URL: 'http://meilisearch:7700',
  MEILISEARCH_MASTER_KEY: 'a-master-key-for-tests',
  STORAGE_ENDPOINT: 'http://storage:9000',
  STORAGE_BUCKET: 'media',
  STORAGE_ACCESS_KEY_ID: 'key',
  STORAGE_SECRET_ACCESS_KEY: 'a-secret-for-tests',
  MAIL_URL: 'http://mailpit:8025',
  CHECK_PASSWORD: 'a-password-for-tests',
};
const COMMIT = 'a'.repeat(40);
const ADMIN = 'https://admin.staging.example.com';
const STORE = 'https://staging-check.stores.example.net';

interface Asked {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  readonly body: string;
}
type Answer = Response | ((asked: Asked) => Response);

/** Answers each `METHOD url` with its next answer, the last one again and again. */
function fakeFetch(routes: Readonly<Record<string, Answer | readonly Answer[]>>) {
  const asked: Asked[] = [];
  const left = new Map<string, Answer[]>();
  for (const [route, answers] of Object.entries(routes)) {
    left.set(
      route,
      answers instanceof Response || typeof answers === 'function' ? [answers] : [...answers],
    );
  }
  const fetchFn: typeof fetch = (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = init.body instanceof URLSearchParams ? init.body.toString() : init.body;
    const call: Asked = {
      method: init.method ?? 'GET',
      url,
      headers: new Headers(init.headers),
      body: typeof body === 'string' ? body : '',
    };
    asked.push(call);
    const answers = left.get(`${call.method} ${url}`) ?? [];
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    if (answer === undefined) throw new Error(`Not expected: ${call.method} ${url}`);
    return Promise.resolve(typeof answer === 'function' ? answer(call) : answer.clone());
  };
  return { fetch: fetchFn, asked };
}

const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init);
const seeOther = (location: string, ...cookies: string[]) => {
  const headers = new Headers({ location });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
};

const pages = {
  [`GET ${STORE}/products/check-lamp`]: new Response(
    '<form><input type="hidden" name="shown" value="var_1"></form>',
  ),
  [`POST ${STORE}/cart/add`]: seeOther('/cart', '__Host-cart=token; Path=/; Secure'),
  [`GET ${STORE}/cart`]: new Response('the cart'),
  [`POST ${STORE}/checkout/information`]: seeOther('/checkout?step=shipping'),
  [`GET ${STORE}/checkout?step=shipping`]: new Response(
    '<input type="radio" name="rate" value="rate_1" required checked>',
    {
      headers: {
        'content-security-policy':
          "default-src 'none'; style-src 'sha256-a='; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        'cache-control': 'private, no-store',
        'strict-transport-security': 'max-age=63072000',
        'x-content-type-options': 'nosniff',
      },
    },
  ),
  [`POST ${STORE}/checkout/shipping`]: seeOther('/checkout'),
  [`GET ${STORE}/checkout`]: new Response(
    '<input type="hidden" name="total" value="1990"><input type="radio" name="method" value="pay_1">',
  ),
  [`POST ${STORE}/checkout/pay`]: seeOther('/orders/token', '__Host-cart=; Max-Age=0'),
  [`GET ${STORE}/orders/token`]: new Response('<h1>Order #1001</h1>'),
};

const account = {
  [`POST ${ADMIN}/api/auth/v1/login`]: json({}, { headers: { 'set-cookie': 'session=s; Secure' } }),
  [`GET ${ADMIN}/api/admin/v1/organizations`]: json({ data: [{ id: 'org_1' }] }),
  [`GET ${ADMIN}/api/admin/v1/stores`]: json({
    data: [{ id: 'store_1', handle: 'staging-check' }],
  }),
  ...Object.fromEntries(
    ['shipping/zones', 'payments/providers', 'products'].map((path) => [
      `GET ${ADMIN}/api/admin/v1/stores/store_1/${path}`,
      json({ data: [{}] }),
    ]),
  ),
};

const options = (fetchFn: typeof fetch) => ({
  adminUrl: ADMIN,
  mailUrl: settings.MAIL_URL,
  email: 'check@example.com',
  password: settings.CHECK_PASSWORD,
  fetch: fetchFn,
  sleep: () => Promise.resolve(),
});

describe('prepare', () => {
  it('opens the bucket to the admin alone and says no key', async () => {
    const sent: unknown[] = [];
    const storage = { send: (command: unknown) => Promise.resolve(sent.push(command)) } as never;
    const key = searchKeyValue(settings.MEILISEARCH_MASTER_KEY);
    const { fetch } = fakeFetch({
      [`GET http://meilisearch:7700/keys/${SEARCH_KEY.uid}`]: json({ ...SEARCH_KEY, key }),
    });

    const lines = await prepare(settings, storage, fetch);

    expect((sent[1] as PutBucketCorsCommand).input.CORSConfiguration?.CORSRules?.[0]).toMatchObject(
      { AllowedOrigins: [ADMIN] },
    );
    expect(lines.join('\n')).toContain('application key unchanged');
    expect(lines.join('\n')).not.toContain(key);
  });
});

describe('checkRelease', () => {
  const healthy = {
    [`GET ${ADMIN}/api/version`]: json({ service: 'api', version: '0.0.0', commit: COMMIT }),
    'GET https://api.staging.example.com/readyz': json({ status: 'ready' }),
    [`GET ${ADMIN}/`]: new Response('<div id="root"></div>'),
    [`GET ${ADMIN}/config.js`]: new Response('{"VITE_STORES_DOMAIN":"stores.example.net"}'),
    ...account,
    ...pages,
  };
  const check = (changes: Record<string, Response>) => {
    const said: string[] = [];
    const { fetch } = fakeFetch({ ...healthy, ...changes });
    return checkRelease(settings, COMMIT, fetch, (line) => said.push(line)).then(() => said);
  };

  it('passes when every part answers and an order comes out', async () => {
    expect((await check({})).at(-1)).toBe('ok  a shopper bought something: #1001');
  });

  it.each([
    ['another release answers', `GET ${ADMIN}/api/version`, json({ commit: 'b'.repeat(40) })],
    [
      'something is only half ready',
      'GET https://api.staging.example.com/readyz',
      json({ status: 'degraded' }),
    ],
    ['the admin is of another environment', `GET ${ADMIN}/config.js`, new Response('{}')],
    ['a page fails', `GET ${STORE}/products/check-lamp`, new Response('', { status: 500 })],
    [
      'the checkout lost its policy',
      `GET ${STORE}/checkout?step=shipping`,
      new Response('<input type="radio" name="rate" value="rate_1">'),
    ],
  ])('fails when %s', async (_case, route, answer) => {
    await expect(check({ [route]: answer })).rejects.toThrow();
  });
});

describe('ensureCheckStore', () => {
  it('uses the store of an earlier deployment as it is', async () => {
    const { fetch, asked } = fakeFetch(account);

    await expect(ensureCheckStore(options(fetch))).resolves.toEqual({
      handle: 'staging-check',
      created: false,
    });
    expect(asked.filter(({ method }) => method !== 'GET')).toHaveLength(1);
    expect(asked.at(-1)?.headers.get('cookie')).toBe('session=s');
  });

  it('makes the account, confirmed by its email, and the store the first time', async () => {
    const base = `${ADMIN}/api/admin/v1`;
    const search = `GET http://mailpit:8025/api/v1/search?query=${encodeURIComponent('to:"check@example.com"')}`;
    const { fetch, asked } = fakeFetch({
      ...account,
      [`POST ${ADMIN}/api/auth/v1/login`]: [
        json({}, { status: 401 }),
        json({}, { headers: { 'set-cookie': 'session=s; Secure' } }),
      ],
      [`POST ${ADMIN}/api/auth/v1/signup`]: json({}),
      // The worker needs a moment.
      [search]: [json({ messages: [] }), json({ messages: [{ ID: 'm1' }] })],
      'GET http://mailpit:8025/api/v1/message/m1': json({
        Text: `Confirm: ${ADMIN}/verify-email#token=a%2Bb`,
      }),
      [`POST ${ADMIN}/api/auth/v1/verify-email`]: new Response(null, { status: 204 }),
      [`GET ${base}/stores`]: json({ data: [] }),
      [`POST ${base}/organizations/org_1/stores`]: json({ id: 'store_1' }, { status: 201 }),
      [`GET ${base}/stores/store_1/shipping/zones`]: json({ data: [] }),
      [`POST ${base}/stores/store_1/shipping/zones`]: json({ id: 'zone_1' }),
      [`POST ${base}/stores/store_1/shipping/zones/zone_1/rates`]: json({}),
      [`GET ${base}/stores/store_1/payments/providers`]: json({ data: [] }),
      [`POST ${base}/stores/store_1/payments/providers`]: json({}),
      [`GET ${base}/stores/store_1/products`]: json({ data: [] }),
      [`POST ${base}/stores/store_1/products`]: json({}),
    });

    await expect(ensureCheckStore(options(fetch))).resolves.toMatchObject({ created: true });
    expect(asked.find(({ url }) => url.endsWith('/verify-email'))?.body).toBe('{"token":"a+b"}');
  });

  it('says what an address answered when it refuses', async () => {
    const { fetch } = fakeFetch({
      ...account,
      [`GET ${ADMIN}/api/admin/v1/organizations`]: new Response('no', { status: 500 }),
    });

    await expect(ensureCheckStore(options(fetch))).rejects.toThrow(
      '/organizations answered 500: no',
    );
  });
});

describe('purchase', () => {
  it('sends what the pages offer, with the cookies they set', async () => {
    const { fetch, asked } = fakeFetch(pages);

    await expect(purchase(STORE, fetch)).resolves.toBe('#1001');
    const sent = (path: string) => asked.find(({ url }) => url === `${STORE}${path}`);
    expect(sent('/cart/add')?.body).toBe('id=var_1&quantity=1');
    expect(sent('/checkout/pay')?.body).toBe('method=pay_1&total=1990&terms=on');
    expect(sent('/checkout/pay')?.headers.get('cookie')).toBe('__Host-cart=token');
    expect(sent('/orders/token')?.headers.get('cookie')).toBe('');
  });

  it.each([
    ['no variant', `GET ${STORE}/products/check-lamp`, new Response(''), 'offers no variant'],
    ['no shipping', `GET ${STORE}/checkout?step=shipping`, new Response(''), 'no shipping'],
    ['no payment', `GET ${STORE}/checkout`, new Response(''), 'no payment'],
    ['no order', `POST ${STORE}/checkout/pay`, seeOther('/checkout'), 'ended at /checkout'],
    ['no end', `GET ${STORE}/cart`, seeOther('/cart'), 'redirects without end'],
  ])('fails with %s', async (_case, route, answer, message) => {
    await expect(purchase(STORE, fakeFetch({ ...pages, [route]: answer }).fetch)).rejects.toThrow(
      message,
    );
  });
});
