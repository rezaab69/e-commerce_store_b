import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAdminClient, paginate, StoreApiError } from './admin.ts';
import type { ClientOptions } from './client.ts';
import { createStorefrontClient } from './storefront.ts';

const STORE = 'store_01h455vb4pex5vsknk084sn02q';
const TOKEN = `sbt_${'a'.repeat(43)}`;

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: unknown;
}

type Answer = Response | Error;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: {
      'content-type': status < 400 ? 'application/json' : 'application/problem+json',
      'x-request-id': 'req_1',
      ...headers,
    },
  });

const problem = (status: number, code: string, headers: Record<string, string> = {}) =>
  json(
    status,
    { type: 'about:blank', status, code, title: code, detail: `It is ${code}.` },
    headers,
  );

/** A `fetch` that answers in turn and keeps what was sent. */
function answering(...answers: readonly Answer[]) {
  const sent: Sent[] = [];
  const left = [...answers];
  const fake: typeof fetch = (input, init = {}) => {
    init.signal?.throwIfAborted();
    sent.push({
      url: input instanceof Request ? input.url : input.toString(),
      method: init.method ?? 'GET',
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : null,
    });
    const next = left.shift() ?? new Error('Nothing left to answer');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  return { sent, fetch: fake };
}

const admin = (fake: typeof fetch, options: Partial<ClientOptions> = {}) =>
  createAdminClient({
    baseUrl: 'https://api.example.com/',
    storeId: STORE,
    token: TOKEN,
    fetch: fake,
    ...options,
  });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a call', () => {
  it('goes to the store of the client with its token, the query spelled out', async () => {
    const { sent, fetch } = answering(json(200, { data: [], page: { nextCursor: null } }));
    await admin(fetch).listProducts({ query: { q: 'lamp & co', limit: 5 } });

    expect(sent[0]?.url).toBe(
      `https://api.example.com/admin/v1/stores/${STORE}/products?q=lamp+%26+co&limit=5`,
    );
    expect(sent[0]?.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(sent[0]?.headers.has('content-type')).toBe(false);
  });

  it('sends the version it changes and the body, and answers nothing for 204', async () => {
    const { sent, fetch } = answering(
      json(200, { version: 4 }),
      new Response(null, { status: 204 }),
    );
    const client = admin(fetch);
    const params = { productId: 'prod_1/2' };
    await client.updateProduct({ params, expectedVersion: 3, body: { title: 'Lamp' } });
    expect(sent[0]).toMatchObject({ method: 'PATCH', body: { title: 'Lamp' } });
    expect(sent[0]?.url).toMatch(/\/products\/prod_1%2F2$/);
    expect(sent[0]?.headers.get('if-match')).toBe('"3"');

    await expect(client.deleteProduct({ params, expectedVersion: 4 })).resolves.toBeUndefined();
  });

  it('refuses to send a credential in the clear, or a path with a part missing', async () => {
    const { sent, fetch } = answering();
    expect(() => admin(fetch, { baseUrl: 'http://api.example.com' })).toThrow('https://');
    expect(() => admin(fetch, { baseUrl: 'http://localhost:4000' })).not.toThrow();
    await expect(admin(fetch).getProduct({ params: { productId: '' } })).rejects.toThrow(
      'getProduct needs params.productId',
    );
    expect(sent).toHaveLength(0);
  });
});

describe('a failure', () => {
  it('carries the problem and the request to name to support', async () => {
    const { fetch } = answering(problem(404, 'not_found'));
    const error = await admin(fetch)
      .getProduct({ params: { productId: 'prod_1' } })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(StoreApiError);
    expect(error).toMatchObject({
      operation: 'getProduct',
      status: 404,
      code: 'not_found',
      requestId: 'req_1',
      message: 'getProduct: It is not_found. (HTTP 404)',
    });
  });

  it('of something in front of the API has no code, nor an answer that is no JSON', async () => {
    const page = new Response('<h1>Blocked</h1>', { status: 403 });
    const { fetch } = answering(page, new Response('<h1>Hello</h1>', { status: 200 }));
    const client = admin(fetch);
    await expect(client.getStore()).rejects.toMatchObject({
      status: 403,
      code: null,
      problem: null,
    });
    await expect(client.getStore()).rejects.toMatchObject({ status: 200, code: null });
  });
});

describe('trying again', () => {
  it('waits for as long as the API asks when the limit is reached, whatever the call', async () => {
    vi.useFakeTimers();
    const { sent, fetch } = answering(
      problem(429, 'rate_limited', { 'retry-after': '3' }),
      json(200, { version: 2 }),
    );
    const call = admin(fetch).updateProduct({
      params: { productId: 'prod_1' },
      expectedVersion: 1,
      body: {},
    });
    await vi.advanceTimersByTimeAsync(2_999);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(call).resolves.toEqual({ version: 2 });
  });

  it('repeats a creation under one key, so that nothing is made twice', async () => {
    vi.useFakeTimers();
    const { sent, fetch } = answering(
      new TypeError('connection reset'),
      new Response('Bad gateway', { status: 502 }),
      json(201, { id: 'prod_1' }),
    );
    const call = admin(fetch).createProduct({ body: { title: 'Lamp' } });
    await vi.runAllTimersAsync();
    await expect(call).resolves.toEqual({ id: 'prod_1' });
    const keys = new Set(sent.map(({ headers }) => headers.get('idempotency-key')));
    expect(sent).toHaveLength(3);
    expect(keys.size).toBe(1);
    expect([...keys][0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('never repeats a change that may have been made', async () => {
    const reset = new TypeError('connection reset');
    const { sent, fetch } = answering(reset, new Response('', { status: 503 }));
    const client = admin(fetch);
    const change = { params: { productId: 'prod_1' }, expectedVersion: 1, body: {} };
    await expect(client.updateProduct(change)).rejects.toMatchObject({
      status: null,
      cause: reset,
    });
    await expect(client.updateProduct(change)).rejects.toMatchObject({ status: 503 });
    expect(sent).toHaveLength(2);
  });

  it('ends after the retries it was given', async () => {
    const { sent, fetch } = answering(new TypeError('no network'), json(200, {}));
    await expect(admin(fetch, { maxRetries: 0 }).getStore()).rejects.toMatchObject({
      status: null,
    });
    expect(sent).toHaveLength(1);
  });

  it('ends at once when the caller cancels, also while it waits', async () => {
    vi.useFakeTimers();
    const { sent, fetch } = answering(problem(429, 'rate_limited', { 'retry-after': '20' }));
    const cancel = new AbortController();
    const call = admin(fetch).getStore({}, { signal: cancel.signal });
    const settled = expect(call).rejects.toThrow('enough');
    await vi.advanceTimersByTimeAsync(10);
    cancel.abort(new Error('enough'));
    await settled;
    await expect(admin(fetch).getStore({}, { signal: cancel.signal })).rejects.toThrow('enough');
    expect(sent).toHaveLength(1);
  });
});

describe('a deprecated operation', () => {
  const headers = { deprecation: '@1796083200', sunset: 'Wed, 01 Dec 2027 00:00:00 GMT' };

  it('is told of once', async () => {
    const onDeprecated = vi.fn();
    const { fetch } = answering(json(200, {}, headers), json(200, {}, headers));
    const client = admin(fetch, { onDeprecated });
    await client.getStore();
    await client.getStore();
    expect(onDeprecated.mock.calls).toEqual([
      [{ operation: 'getStore', sunset: new Date('2027-12-01T00:00:00.000Z') }],
    ]);
  });

  it('is written as a warning unless somebody listens', async () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue();
    const { fetch } = answering(json(200, {}, headers), json(200, {}, { deprecation: '@1' }));
    const client = admin(fetch);
    await client.getStore();
    await client.listProducts();
    expect(warn.mock.calls).toEqual([
      ['The API operation getStore is deprecated. It stops working on 2027-12-01.'],
      ['The API operation listProducts is deprecated.'],
    ]);
  });
});

describe('paginate', () => {
  it('goes through every page with the same request', async () => {
    const page = (ids: string[], nextCursor: string | null) =>
      json(200, {
        data: ids.map((id) => ({ id })),
        page: { nextCursor, hasMore: nextCursor !== null },
      });
    const { sent, fetch } = answering(page(['a', 'b'], 'next'), page(['c'], null));
    const ids: string[] = [];
    for await (const product of paginate(admin(fetch).listProducts, { query: { limit: 2 } })) {
      ids.push(product.id);
    }
    expect(ids).toEqual(['a', 'b', 'c']);
    expect(sent.map(({ url }) => new URL(url).search)).toEqual([
      '?limit=2',
      '?limit=2&cursor=next',
    ]);
  });
});

describe('the storefront client', () => {
  it('sends the publishable key, and the token of the cart it is about', async () => {
    const { sent, fetch } = answering(json(200, {}));
    const client = createStorefrontClient({
      baseUrl: 'https://api.example.com',
      publishableKey: 'pk_1',
      fetch,
    });
    await client.getCart({ params: { cartId: 'cart_1' }, cartToken: 'secret' });
    expect(sent[0]?.headers.get('x-publishable-key')).toBe('pk_1');
    expect(sent[0]?.headers.get('x-cart-token')).toBe('secret');
    expect(sent[0]?.headers.has('authorization')).toBe(false);
  });
});
