import { PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { storeSource } from './store.ts';

const STORE = {
  id: 'store_01jcz7m3k8e4rt5v6w7x8y9zab',
  handle: 'lamps',
  name: 'Lamps of Kiel',
  status: 'active',
  countryCode: 'DE',
  currencyCode: 'EUR',
  defaultLocale: 'en',
  timezone: 'Europe/Berlin',
  primaryDomain: 'lamps.example',
  theme: null,
  customerAccounts: true,
  policies: ['refund'],
};
const ACCESS = { apiUrl: 'https://api.example', publishableKey: 'key-of-the-store' };

/** Answers every question of the test with `body`, and keeps what was asked. */
function apiAnswering(body: unknown, status = 200): Request[] {
  const asked: Request[] = [];
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    asked.push(new Request(input, init));
    return Promise.resolve(Response.json(body, { status }));
  });
  return asked;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('storeSource', () => {
  it('reads the store with its publishable key', async () => {
    const asked = apiAnswering(STORE);
    const source = await storeSource(ACCESS);

    expect(source).toMatchObject({
      isSample: false,
      store: { name: 'Lamps of Kiel', customerAccounts: true, policies: ['refund'] },
      currency: 'EUR',
      timeZone: 'Europe/Berlin',
    });
    expect(asked.map(({ url }) => url)).toEqual(['https://api.example/storefront/v1/store']);
    expect(asked[0]?.headers.get(PUBLISHABLE_KEY_HEADER)).toBe('key-of-the-store');
  });

  it('says so when the key is refused, or the currency is none', async () => {
    apiAnswering({ code: 'unauthenticated' }, 401);
    await expect(storeSource(ACCESS)).rejects.toThrow();

    apiAnswering({ ...STORE, currencyCode: 'ABC' });
    await expect(storeSource(ACCESS)).rejects.toThrow('Unknown currency ABC');
  });
});
