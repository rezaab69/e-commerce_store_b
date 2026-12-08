import { EnvValidationError, validateEnv } from '@sb/config/env';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { releaseName, TELEMETRY_ENV_SHAPE } from './settings.ts';

const schema = z.object(TELEMETRY_ENV_SHAPE);

describe('TELEMETRY_ENV_SHAPE', () => {
  it('exports nothing and keeps every trace by default', () => {
    expect(validateEnv(schema, {})).toEqual({
      TRACE_SAMPLE_RATIO: 1,
      METRIC_EXPORT_INTERVAL_MS: 60_000,
    });
  });

  it('reads an endpoint, a ratio, an interval, a DSN and a commit', () => {
    expect(
      validateEnv(schema, {
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318',
        TRACE_SAMPLE_RATIO: '0.25',
        METRIC_EXPORT_INTERVAL_MS: '10000',
        ERROR_TRACKING_DSN: 'https://public@errors.example/1',
        RELEASE_COMMIT: 'abc1234',
      }),
    ).toEqual({
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318',
      TRACE_SAMPLE_RATIO: 0.25,
      METRIC_EXPORT_INTERVAL_MS: 10_000,
      ERROR_TRACKING_DSN: 'https://public@errors.example/1',
      RELEASE_COMMIT: 'abc1234',
    });
  });

  it.each([
    ['TRACE_SAMPLE_RATIO', '1.5'],
    ['TRACE_SAMPLE_RATIO', '-0.1'],
    ['TRACE_SAMPLE_RATIO', 'half'],
    ['METRIC_EXPORT_INTERVAL_MS', '10'],
    ['OTEL_EXPORTER_OTLP_ENDPOINT', 'grpc://collector:4317'],
    ['ERROR_TRACKING_DSN', 'not a url'],
    ['RELEASE_COMMIT', 'main'],
  ])('refuses %s=%s', (name, value) => {
    expect(() => validateEnv(schema, { [name]: value })).toThrow(EnvValidationError);
  });
});

describe('releaseName', () => {
  it('names a release by its commit, or as development without one', () => {
    expect(releaseName('abc1234')).toBe('storebuilder@abc1234');
    expect(releaseName(undefined)).toBe('storebuilder@development');
  });
});
