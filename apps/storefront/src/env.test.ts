import { EnvValidationError } from '@sb/config/env';
import { describe, expect, it } from 'vitest';

import { loadStorefrontEnv } from './env.ts';

describe('loadStorefrontEnv', () => {
  it('has working defaults in development and test', () => {
    const local = {
      STORES_DOMAIN: 'stores.localhost',
      API_URL: 'http://127.0.0.1:4000',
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
    expect(
      loadStorefrontEnv({
        APP_ENV: 'production',
        STORES_DOMAIN: 'myshops.example',
        API_URL: 'http://api.internal:4000',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.internal:4318',
      }),
    ).toEqual({
      APP_ENV: 'production',
      STORES_DOMAIN: 'myshops.example',
      API_URL: 'http://api.internal:4000',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.internal:4318',
      TRACE_SAMPLE_RATIO: 1,
      METRIC_EXPORT_INTERVAL_MS: 60_000,
    });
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

  it('rejects an unknown environment', () => {
    expect(() => loadStorefrontEnv({ APP_ENV: 'qa' })).toThrow(/APP_ENV/);
  });
});
