import { EnvValidationError } from '@sb/config/env';
import { describe, expect, it } from 'vitest';

import { loadStorefrontEnv } from './env.ts';

const KEYS = `new:${'ab'.repeat(32)},old:${'cd'.repeat(32)}`;

describe('loadStorefrontEnv', () => {
  it('has working defaults in development and test', () => {
    const local = {
      STORES_DOMAIN: 'stores.localhost',
      API_URL: 'http://127.0.0.1:4000',
      STOREFRONT_SERVICE_KEYS: `local:${'00112233445566778899aabbccddeeff'.repeat(2)}`,
      ADMIN_URL: 'http://localhost:5173',
      VALKEY_URL: 'redis://127.0.0.1:6379',
      STORES_SCHEME: 'http',
      STORES_PORT: 3000,
      WEB_VITALS_SAMPLE_RATE: 0.1,
      TRUST_PROXY_HOPS: 0,
      TRACE_SAMPLE_RATIO: 1,
      METRIC_EXPORT_INTERVAL_MS: 60_000,
    };
    expect(loadStorefrontEnv({})).toEqual({ APP_ENV: 'development', ...local });
    expect(loadStorefrontEnv({ APP_ENV: 'test', STORES_DOMAIN: '' })).toEqual({
      APP_ENV: 'test',
      ...local,
    });
  });

  it('requires the stores domain and the API address in staging and production', () => {
    expect(() => loadStorefrontEnv({ APP_ENV: 'production' })).toThrow(EnvValidationError);
    expect(() => loadStorefrontEnv({ APP_ENV: 'staging' })).toThrow(/STORES_DOMAIN: is required/);
    expect(() => loadStorefrontEnv({ APP_ENV: 'staging' })).toThrow(/API_URL: is required/);
    expect(() => loadStorefrontEnv({ APP_ENV: 'staging' })).toThrow(
      /STOREFRONT_SERVICE_KEYS: is required/,
    );
    expect(() => loadStorefrontEnv({ APP_ENV: 'staging' })).toThrow(/ADMIN_URL: is required/);
    expect(() => loadStorefrontEnv({ APP_ENV: 'staging' })).toThrow(/VALKEY_URL: is required/);
    expect(
      loadStorefrontEnv({
        APP_ENV: 'production',
        STORES_DOMAIN: 'myshops.example',
        API_URL: 'http://api.internal:4000',
        STOREFRONT_SERVICE_KEYS: KEYS,
        ADMIN_URL: 'https://admin.myshops.example',
        VALKEY_URL: 'rediss://cache.internal:6379',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.internal:4318',
      }),
    ).toEqual({
      APP_ENV: 'production',
      STORES_DOMAIN: 'myshops.example',
      API_URL: 'http://api.internal:4000',
      STOREFRONT_SERVICE_KEYS: KEYS,
      ADMIN_URL: 'https://admin.myshops.example',
      VALKEY_URL: 'rediss://cache.internal:6379',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.internal:4318',
      STORES_SCHEME: 'https',
      WEB_VITALS_SAMPLE_RATE: 0.1,
      TRUST_PROXY_HOPS: 0,
      TRACE_SAMPLE_RATIO: 1,
      METRIC_EXPORT_INTERVAL_MS: 60_000,
    });
  });

  it('takes the scheme and port stores are served at, for the addresses it writes', () => {
    expect(loadStorefrontEnv({ STORES_SCHEME: 'https', STORES_PORT: '8443' })).toMatchObject({
      STORES_SCHEME: 'https',
      STORES_PORT: 8443,
    });
    expect(() => loadStorefrontEnv({ STORES_SCHEME: 'ftp' })).toThrow(/STORES_SCHEME/);
    expect(() => loadStorefrontEnv({ STORES_PORT: '70000' })).toThrow(/STORES_PORT/);
  });

  it('takes the share of page views that send their Core Web Vitals, from none to all', () => {
    expect(loadStorefrontEnv({ WEB_VITALS_SAMPLE_RATE: '0' })).toMatchObject({
      WEB_VITALS_SAMPLE_RATE: 0,
    });
    expect(loadStorefrontEnv({ WEB_VITALS_SAMPLE_RATE: '1' })).toMatchObject({
      WEB_VITALS_SAMPLE_RATE: 1,
    });
    expect(() => loadStorefrontEnv({ WEB_VITALS_SAMPLE_RATE: '1.5' })).toThrow(
      /WEB_VITALS_SAMPLE_RATE/,
    );
    expect(() => loadStorefrontEnv({ WEB_VITALS_SAMPLE_RATE: '-0.1' })).toThrow(
      /WEB_VITALS_SAMPLE_RATE/,
    );
  });

  it('rejects an API address that is not an HTTP URL', () => {
    expect(() => loadStorefrontEnv({ API_URL: 'api.internal:4000' })).toThrow(/API_URL/);
  });

  it('rejects a stores domain that is not a lowercase domain name', () => {
    expect(() => loadStorefrontEnv({ STORES_DOMAIN: 'Shops.Example' })).toThrow(
      /STORES_DOMAIN: must be a lowercase domain name/,
    );
    expect(() => loadStorefrontEnv({ STORES_DOMAIN: 'https://shops.example' })).toThrow(
      EnvValidationError,
    );
  });

  it('rejects a key ring that is malformed, without repeating it', () => {
    expect(() => loadStorefrontEnv({ STOREFRONT_SERVICE_KEYS: 'current:short-secret' })).toThrow(
      /STOREFRONT_SERVICE_KEYS: must be <id>:<hexadecimal key/,
    );
    expect(() =>
      loadStorefrontEnv({ STOREFRONT_SERVICE_KEYS: 'current:short-secret' }),
    ).not.toThrow(/short-secret/);
  });

  it('rejects an unknown environment', () => {
    expect(() => loadStorefrontEnv({ APP_ENV: 'qa' })).toThrow(/APP_ENV/);
  });
});
