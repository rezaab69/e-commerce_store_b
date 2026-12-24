import { EnvValidationError } from '@sb/config/env';
import { describe, expect, it } from 'vitest';

import { readAdminEnv } from './env.ts';

describe('readAdminEnv (P0.8.3)', () => {
  it('takes what /config.js says over what the build carries, and the build over the defaults', () => {
    const build = { VITE_STORES_DOMAIN: 'stores.build.example', VITE_API_BASE_URL: '/built' };

    expect(readAdminEnv(build, { VITE_STORES_DOMAIN: 'stores.staging.example' })).toMatchObject({
      VITE_STORES_DOMAIN: 'stores.staging.example',
      VITE_API_BASE_URL: '/built',
    });
    expect(readAdminEnv({})).toMatchObject({
      VITE_STORES_DOMAIN: 'stores.localhost',
      VITE_API_BASE_URL: '/api',
    });
  });

  it('treats an empty setting as one that is not set', () => {
    const env = readAdminEnv({}, { VITE_API_BASE_URL: '' });

    expect(env.VITE_API_BASE_URL).toBe('/api');
  });

  it('refuses a setting of the environment that is wrong', () => {
    expect(() => readAdminEnv({}, { VITE_STORES_DOMAIN: 'https://stores.example' })).toThrow(
      EnvValidationError,
    );
  });
});
