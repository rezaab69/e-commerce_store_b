import { validateEnv } from '@sb/config/env';
import { describe, expect, it } from 'vitest';
import { infraEnvSchema } from './env.ts';
import {
  SERVICES,
  TELEMETRY_SERVICE,
  activeServices,
  parseComposePs,
  serviceAddresses,
  statusReport,
} from './status.ts';

const config = validateEnv(infraEnvSchema, {});
const addresses = serviceAddresses(config);

describe('parseComposePs', () => {
  it('reads one JSON object per line, as Docker Compose prints them', () => {
    const output = [
      '{"Name":"storebuilder-postgres-1","Service":"postgres","State":"running","Health":"healthy","Publishers":[]}',
      '{"Name":"storebuilder-valkey-1","Service":"valkey","State":"running","Health":"starting"}',
      '',
    ].join('\n');
    expect(parseComposePs(output)).toEqual([
      { service: 'postgres', state: 'running', health: 'healthy' },
      { service: 'valkey', state: 'running', health: 'starting' },
    ]);
  });

  it('also reads a single JSON array, as older versions print them', () => {
    expect(parseComposePs('[{"Service":"mailpit","State":"exited","Health":""}]')).toEqual([
      { service: 'mailpit', state: 'exited', health: '' },
    ]);
  });

  it('treats a container without a health field as having no health check', () => {
    expect(parseComposePs('{"Service":"valkey","State":"created"}\r\n')).toEqual([
      { service: 'valkey', state: 'created', health: '' },
    ]);
  });

  it('returns nothing when no container exists', () => {
    expect(parseComposePs('')).toEqual([]);
    expect(parseComposePs('\n')).toEqual([]);
  });

  it('rejects output it does not understand', () => {
    expect(() => parseComposePs('not json')).toThrow();
    expect(() => parseComposePs('{"State":"running"}')).toThrow();
  });
});

describe('serviceAddresses', () => {
  it('shows where each service listens on this machine', () => {
    expect(addresses).toEqual({
      postgres: 'postgres://localhost:5432/storebuilder',
      valkey: 'redis://localhost:6379',
      meilisearch: 'http://localhost:7700',
      storage: 'http://localhost:9000 (console http://localhost:9001)',
      imgproxy: 'http://localhost:8080',
      mailpit: 'http://localhost:8025 (SMTP localhost:1025)',
      telemetry:
        'http://localhost:16686 (OTLP http://localhost:4318, metrics http://localhost:8889/metrics)',
    });
  });

  it('follows the configured ports', () => {
    const custom = validateEnv(infraEnvSchema, {
      SB_POSTGRES_PORT: '15432',
      SB_MAILPIT_SMTP_PORT: '2525',
    });
    expect(serviceAddresses(custom).postgres).toBe('postgres://localhost:15432/storebuilder');
    expect(serviceAddresses(custom).mailpit).toBe('http://localhost:8025 (SMTP localhost:2525)');
  });
});

describe('activeServices', () => {
  it('runs the telemetry service only when it is switched on', () => {
    expect(activeServices(config)).toEqual(SERVICES);
    expect(activeServices(validateEnv(infraEnvSchema, { SB_TELEMETRY: 'true' }))).toEqual([
      ...SERVICES,
      TELEMETRY_SERVICE,
    ]);
  });
});

describe('statusReport', () => {
  it('reports the telemetry service when it is one of the services', () => {
    const report = statusReport(
      [{ service: 'telemetry', state: 'running', health: 'healthy' }],
      addresses,
      [TELEMETRY_SERVICE],
    );
    expect(report).toEqual({
      healthy: true,
      lines: [
        'ok    telemetry   running, healthy          http://localhost:16686 (OTLP http://localhost:4318, metrics http://localhost:8889/metrics)',
      ],
    });
  });

  it('is healthy when every service runs and passes its health check', () => {
    const containers = SERVICES.map((service) => ({
      service,
      state: 'running',
      health: 'healthy',
    }));
    const report = statusReport(containers, addresses);
    expect(report.healthy).toBe(true);
    expect(report.lines).toHaveLength(SERVICES.length);
    expect(report.lines[0]).toBe(
      'ok    postgres    running, healthy          postgres://localhost:5432/storebuilder',
    );
    expect(report.lines[2]).toBe(
      'ok    meilisearch running, healthy          http://localhost:7700',
    );
  });

  it('names every service that is unhealthy, unchecked, stopped or missing', () => {
    const report = statusReport(
      [
        { service: 'postgres', state: 'running', health: 'unhealthy' },
        { service: 'valkey', state: 'running', health: '' },
        { service: 'meilisearch', state: 'exited', health: '' },
        { service: 'imgproxy', state: 'running', health: 'healthy' },
        { service: 'mailpit', state: 'running', health: 'starting' },
      ],
      addresses,
    );
    expect(report.healthy).toBe(false);
    expect(report.lines.map((line) => line.slice(0, 44).trimEnd())).toEqual([
      'FAIL  postgres    running, unhealthy',
      'FAIL  valkey      running, no health check',
      'FAIL  meilisearch exited, no health check',
      'FAIL  storage     not created',
      'ok    imgproxy    running, healthy',
      'FAIL  mailpit     running, starting',
    ]);
  });
});
