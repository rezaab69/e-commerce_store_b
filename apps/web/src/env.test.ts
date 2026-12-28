import { describe, expect, it } from 'vitest';

import { apiAddressOf, loadWebEnv } from './env.ts';

const DEPLOYED = {
  APP_ENV: 'production',
  WEB_URL: 'https://example.com',
  API_URL: 'http://api:4000',
  ADMIN_URL: 'https://admin.example.com',
  DEMO_URL: 'https://stores.example.com',
};

describe('the settings of the site', () => {
  it('have defaults on a developer’s machine', () => {
    expect(loadWebEnv({})).toMatchObject({ APP_ENV: 'development', TRUST_PROXY_HOPS: 0 });
  });

  it('must be given in production', () => {
    expect(loadWebEnv(DEPLOYED).SUPPORT_EMAIL).toBeUndefined();
    expect(() => loadWebEnv({ ...DEPLOYED, WEB_URL: '' })).toThrow(/WEB_URL/);
  });

  it('take an address for support and one for the status page', () => {
    const env = loadWebEnv({
      ...DEPLOYED,
      SUPPORT_EMAIL: 'help@example.com',
      STATUS_URL: 'https://status.example.com',
    });
    expect(env).toMatchObject({ SUPPORT_EMAIL: 'help@example.com' });
    expect(() => loadWebEnv({ ...DEPLOYED, SUPPORT_EMAIL: 'nobody' })).toThrow(/SUPPORT_EMAIL/);
  });

  it('say where programs reach the API, which may be under a path', () => {
    const inside = { API_URL: 'http://api:4000' };
    expect(apiAddressOf(inside)).toBe('http://api:4000');
    const outside = { ...inside, PUBLIC_API_URL: 'https://admin.example.com/api/' };
    expect(apiAddressOf(outside)).toBe('https://admin.example.com/api');
  });
});
