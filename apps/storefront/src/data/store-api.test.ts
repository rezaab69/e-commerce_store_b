import { PREVIEW_TOKEN_HEADER } from '@sb/contracts';
import { parseKeyRing, SERVICE_TOKEN, verifyToken } from '@sb/contracts/signed-token';
import { manualClock } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import { HttpCache } from './http-cache.ts';
import { createStoreApi } from './store-api.ts';

const KEYS = parseKeyRing(`test:${'ab'.repeat(32)}`);
const NOW = new Date('2026-12-15T10:00:00.000Z');

const STORE = {
  id: 'store_01jxq6fd1ve7t9w5a8m2b3c4d5',
  handle: 'lamps',
  name: 'Lamps',
  status: 'active',
  countryCode: 'US',
  currencyCode: 'USD',
  defaultLocale: 'en',
  timezone: 'UTC',
  primaryDomain: 'lamps.stores.localhost',
  theme: null,
  customerAccounts: true,
};

function reply(cacheControl = 'private, no-cache'): Response {
  return Response.json(STORE, { headers: { 'cache-control': cacheControl, etag: 'W/"1"' } });
}

function setup(options: { previewToken?: string; cache?: boolean } = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(reply()));
  const api = createStoreApi({
    baseUrl: 'http://api.test',
    keys: KEYS,
    claims: { storeId: STORE.id },
    previewToken: options.previewToken ?? null,
    cache: options.cache === false ? null : new HttpCache({ now: () => 0 }),
    clock: manualClock(NOW),
    fetch,
  });
  const headersOf = (call: number) => new Headers(fetch.mock.calls[call]?.[1]?.headers);
  return { api, fetch, headersOf };
}

describe('createStoreApi', () => {
  it('signs every request with a service token naming the store', async () => {
    const { api, fetch, headersOf } = setup();

    expect(await api.getStorefrontStore()).toMatchObject({ id: STORE.id });

    const token =
      headersOf(0)
        .get('authorization')
        ?.replace(/^Bearer /, '') ?? '';
    expect(verifyToken(SERVICE_TOKEN, KEYS, token, NOW)).toEqual({ storeId: STORE.id });
    expect(fetch.mock.calls[0]?.[0]).toBe('http://api.test/storefront/v1/store');
    expect(fetch.mock.calls[0]?.[1]?.cache).toBe('no-store');
    expect(headersOf(0).has(PREVIEW_TOKEN_HEADER)).toBe(false);
  });

  it('asks again with the kept ETag, through the cache', async () => {
    const { api, fetch, headersOf } = setup();
    fetch.mockResolvedValueOnce(reply()).mockResolvedValueOnce(new Response(null, { status: 304 }));

    await api.getStorefrontStore();
    expect(await api.getStorefrontStore()).toMatchObject({ id: STORE.id });
    expect(headersOf(1).get('if-none-match')).toBe('W/"1"');
  });

  it('passes a preview token on, and never caches a draft', async () => {
    const { api, fetch, headersOf } = setup({ previewToken: 'v1.k.p.m' });
    fetch.mockImplementation(() => Promise.resolve(reply('private, max-age=30')));

    await api.getStorefrontStore();
    await api.getStorefrontStore();

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(headersOf(1).get(PREVIEW_TOKEN_HEADER)).toBe('v1.k.p.m');
    expect(headersOf(1).has('if-none-match')).toBe(false);
  });

  it('works without a cache', async () => {
    const { api, fetch } = setup({ cache: false });
    fetch.mockImplementation(() => Promise.resolve(reply('private, max-age=30')));

    await api.getStorefrontStore();
    await api.getStorefrontStore();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
