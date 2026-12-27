import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { StoreProfile } from './stores/host.ts';

// The server listens on a port of its own behind the edge, which shoppers cannot reach: no address
// they are sent to may name it.
const { redirectTo, resolve } = vi.hoisted(() => {
  // The settings of a deployed server, which `env.ts` reads when it is loaded.
  const settings = {
    APP_ENV: 'staging',
    STORES_DOMAIN: 'shops.example',
    STORES_SCHEME: 'https',
    API_URL: 'http://api:4000',
    ADMIN_URL: 'https://admin.example',
    STOREFRONT_SERVICE_KEYS: `test:${'00112233445566778899aabbccddeeff'.repeat(2)}`,
    VALKEY_URL: 'redis://valkey:6379',
  };
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  return {
    redirectTo: vi.fn<() => Promise<{ to: string }>>(),
    resolve: vi.fn<(hostname: string) => Promise<StoreProfile | null>>(),
  };
});
vi.mock('./stores/hosts.ts', () => ({ hosts: { resolve } }));
vi.mock('./data/answers.ts', () => ({ answers: null }));
vi.mock('./data/store-api.ts', () => ({
  createStoreApi: () => ({ resolveStorefrontRedirect: redirectTo }),
}));

const { proxy } = await import('./proxy.ts');

const STORE: StoreProfile = {
  id: 'store_01jxq6fd1ve7t9w5a8m2b3c4d5',
  handle: 'lamps',
  name: 'Lamps',
  status: 'active',
  countryCode: 'DE',
  currencyCode: 'EUR',
  defaultLocale: 'de',
  timezone: 'Europe/Berlin',
  primaryDomain: 'lamps.example',
  theme: { id: 'thi_01jxq6fd1ve7t9w5a8m2b3c4d6', slug: 'base', major: 1, themeVersion: '1.0.0' },
  customerAccounts: true,
};

/** What the server answers a request that the edge sent on: status and `Location`. */
async function visit(host: string, path: string): Promise<readonly [number, string | null]> {
  const response = await proxy(
    new NextRequest(`https://localhost:3000${path}`, {
      headers: { host, 'x-forwarded-proto': 'https' },
    }),
  );
  return [response.status, response.headers.get('location')];
}

describe('the addresses shoppers are sent to, behind the edge', () => {
  beforeEach(() => {
    resolve.mockReset().mockResolvedValue(STORE);
    redirectTo.mockReset();
  });

  it('leads another domain of the store to its primary one', async () => {
    expect(await visit('lamps.shops.example', '/products/desk?color=red')).toEqual([
      308,
      'https://lamps.example/products/desk?color=red',
    ]);
  });

  it('leads an address that moved to where it is now, with its query', async () => {
    redirectTo.mockResolvedValue({ to: '/pages/about?from=old' });
    expect(await visit('lamps.example', '/no/such/page?utm_source=mail&from=x')).toEqual([
      308,
      'https://lamps.example/pages/about?from=old&utm_source=mail',
    ]);
  });

  it('leaves a redirect to another site as the merchant wrote it', async () => {
    redirectTo.mockResolvedValue({ to: 'https://elsewhere.example:8443/a' });
    expect(await visit('lamps.example', '/no/such/page')).toEqual([
      308,
      'https://elsewhere.example:8443/a',
    ]);
  });

  it('leads a visitor without the password to the page that asks for it', async () => {
    resolve.mockResolvedValue({ ...STORE, isPasswordProtected: true, accessKey: 'key' });
    expect(await visit('lamps.example', '/products/desk')).toEqual([
      303,
      'https://lamps.example/password',
    ]);
  });
});
