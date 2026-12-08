// The API against the local services of `pnpm infra:up`, through a real socket.
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { context } from '@opentelemetry/api';
import { suppressTracing } from '@sb/telemetry';
import type { Readiness } from '@sb/contracts';
import { createUuidV7Generator } from '@sb/core';
import { afterEach, describe, expect, inject, it } from 'vitest';

import { testTelemetry } from '../../../test/telemetry.ts';
import { AppModule } from '../../app.module.ts';
import { loadApiEnv } from '../../env.ts';
import { createLogger } from '../logging/logger.ts';
import { createHttpApp } from './http-app.ts';
import { apiFetch } from '../../../test/contract-check.ts';

const { database, valkeyUrl } = inject('testServices');
/** The containers of the test run, as the runtime role. */
const SERVICES = { APP_ENV: 'test', DATABASE_URL: database.runtime, VALKEY_URL: valkeyUrl };

const running: NestFastifyApplication[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()));
});

/** Starts the API on a free loopback port, configured as in development with `overrides`. */
async function startApi(overrides: Record<string, string> = {}): Promise<string> {
  const env = loadApiEnv({ overrides: { ...SERVICES, ...overrides } });
  const logger = createLogger({
    service: 'api',
    level: 'silent',
    environment: env.APP_ENV,
    version: '0',
    destination: new Writable({
      write: (_chunk, _encoding, callback) => {
        callback();
      },
    }),
  });
  const app = await createHttpApp(AppModule.forRoot(env, logger), {
    env,
    logger,
    ids: createUuidV7Generator(),
  });
  running.push(app);
  await app.listen({ host: '127.0.0.1', port: 0 });
  return (await app.getUrl()).replace('[::1]', '127.0.0.1');
}

/** Readiness, once Valkey's background connection has had time to settle on `expected`. */
async function readiness(
  url: string,
  expected: Readiness['status'],
): Promise<{ status: number; body: Readiness }> {
  let last: { status: number; body: Readiness } | undefined;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await apiFetch(`${url}/readyz`);
    last = { status: response.status, body: (await response.json()) as Readiness };
    if (last.body.status === expected) return last;
    await sleep(100);
  }
  if (last === undefined) throw new Error('no answer');
  return last;
}

describe('the API with its services', () => {
  it('answers liveness and version over HTTP', async () => {
    const url = await startApi();

    const health = await apiFetch(`${url}/healthz`);
    const version = await apiFetch(`${url}/version`);

    expect(health.status).toBe(200);
    await expect(health.json()).resolves.toEqual({ status: 'ok' });
    expect(health.headers.get('x-request-id')).toMatch(/^req_/);
    await expect(version.json()).resolves.toMatchObject({ service: 'api', version: '0.0.0' });
  });

  it('is ready with PostgreSQL, as the runtime role, and Valkey', async () => {
    const url = await startApi();

    const { status, body } = await readiness(url, 'ready');

    expect(status).toBe(200);
    expect(body.checks).toEqual([
      expect.objectContaining({ name: 'database', status: 'up', critical: true }),
      expect.objectContaining({ name: 'valkey', status: 'up', critical: false }),
    ]);
  });

  it('is not ready while the database cannot be reached', async () => {
    const url = await startApi({
      DATABASE_URL: 'postgres://sb_runtime:sb-runtime-local-only@127.0.0.1:1/storebuilder',
    });

    const { status, body } = await readiness(url, 'not_ready');

    expect(status).toBe(503);
    expect(body.checks.find(({ name }) => name === 'database')?.status).toBe('down');
  });

  it('stays ready, degraded, while Valkey cannot be reached', async () => {
    const url = await startApi({ VALKEY_URL: 'redis://127.0.0.1:1' });

    const { status, body } = await readiness(url, 'degraded');

    expect(status).toBe(200);
    expect(body.checks.find(({ name }) => name === 'valkey')?.status).toBe('down');
  });

  // Valkey commands are traced too (the `ping` of readiness), but not here: Vitest loads the
  // CommonJS ioredis past the import hook, whereas `node --import ./dist/telemetry.js` does not.
  // The local telemetry profile shows them (P0-WP7 Verify).
  it('traces a request from the caller through the API to PostgreSQL', async () => {
    const url = await startApi();
    await readiness(url, 'ready');
    testTelemetry().reset();
    const traceId = '0af7651916cd43dd8448eb211c80319c';

    // Untraced: this process's fetch instrumentation would otherwise replace the caller's header.
    const response = await context.with(suppressTracing(context.active()), () =>
      apiFetch(`${url}/readyz`, { headers: { traceparent: `00-${traceId}-b7ad6b7169203331-01` } }),
    );
    await response.arrayBuffer();
    // The server span ends after the response has been sent.
    await sleep(50);

    const spans = testTelemetry()
      .spans()
      .filter((span) => span.spanContext().traceId === traceId);
    const server = spans.find(({ name }) => name === 'GET /readyz');
    expect(server?.parentSpanContext?.spanId).toBe('b7ad6b7169203331');
    const database = spans.filter(
      ({ attributes }) => attributes['db.system.name'] === 'postgresql',
    );
    expect(database.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['pg-pool.connect', 'pg.query:SELECT storebuilder_test']),
    );
    for (const span of database) {
      expect(span.parentSpanContext?.spanId).toBe(server?.spanContext().spanId);
    }
    // The statement as written, parameterized; never a value.
    expect(database.find(({ name }) => name.startsWith('pg.query'))?.attributes).toMatchObject({
      'db.query.text': 'select 1',
    });
  });

  it('is not ready with credentials the database refuses', async () => {
    const { host } = new URL(SERVICES.DATABASE_URL);
    const url = await startApi({
      DATABASE_URL: `postgres://sb_runtime:wrong-password@${host}/storebuilder`,
    });

    const { status } = await readiness(url, 'not_ready');

    expect(status).toBe(503);
  });
});
