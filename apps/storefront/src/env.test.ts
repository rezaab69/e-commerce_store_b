import { EnvValidationError } from '@sb/config/env';
import { describe, expect, it } from 'vitest';

import { loadStorefrontEnv } from './env.ts';

describe('loadStorefrontEnv', () => {
  it('has working defaults in development and test', () => {
    expect(loadStorefrontEnv({})).toEqual({
      APP_ENV: 'development',
      STORES_DOMAIN: 'stores.localhost',
    });
    expect(loadStorefrontEnv({ APP_ENV: 'test', STORES_DOMAIN: '' })).toEqual({
      APP_ENV: 'test',
      STORES_DOMAIN: 'stores.localhost',
    });
  });

  it('requires the stores domain in staging and production', () => {
    expect(() => loadStorefrontEnv({ APP_ENV: 'production' })).toThrow(EnvValidationError);
    expect(() => loadStorefrontEnv({ APP_ENV: 'staging' })).toThrow(/STORES_DOMAIN: is required/);
    expect(loadStorefrontEnv({ APP_ENV: 'production', STORES_DOMAIN: 'myshops.example' })).toEqual({
      APP_ENV: 'production',
      STORES_DOMAIN: 'myshops.example',
    });
  });

  it('rejects a stores domain that is not a lowercase domain name', () => {
    expect(() => loadStorefrontEnv({ STORES_DOMAIN: 'Shops.Example' })).toThrow(
      /STORES_DOMAIN: must be a lowercase domain name/,
    );
    expect(() => loadStorefrontEnv({ STORES_DOMAIN: 'https://shops.example' })).toThrow(
      EnvValidationError,
    );
  });

  it('rejects an unknown environment', () => {
    expect(() => loadStorefrontEnv({ APP_ENV: 'qa' })).toThrow(/APP_ENV/);
  });
});
