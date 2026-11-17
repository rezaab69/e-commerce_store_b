import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import { Controller, Get, Inject, Module, type Type } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  defineRoute,
  Problem,
  ROUTE_CONTRACTS,
  type RouteContract,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { appError, createUuidV7Generator, err } from '@sb/core';
import type { Logger } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { AppModule } from '../../app.module.ts';
import { loadApiEnv, LOCAL_DEFAULTS } from '../../env.ts';
import { type DependencyCheck, ReadinessService } from '../health/readiness.ts';
import { createLogger } from '../logging/logger.ts';
import { DATABASE_CONNECTION, LOGGER, READINESS_CHECKS, VALKEY } from '../tokens.ts';
import { ContractInput, Endpoint } from './endpoint.ts';
import {
  BODY_LIMIT_BYTES,
  createFastifyAdapter,
  initHttpApp,
  NEST_HTTP_OPTIONS,
} from './http-app.ts';
import { orProblem } from './problem-filter.ts';

// Fixture routes for the cases the system routes do not exercise.
const echo = defineRoute({
  operationId: 'echo',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/echo/{name}',
  summary: 'Echo',
  params: z.object({ name: z.string().regex(/^[a-z]+$/) }),
  query: z.object({ times: z.coerce.number().int().min(1).max(3).default(1) }),
  body: z.object({ text: z.string().min(1) }),
  responses: { 200: z.object({ echoed: z.string() }), 404: Problem, 422: Problem },
});
const explode = defineRoute({
  operationId: 'explode',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/explode',
  summary: 'Fails unexpectedly',
  responses: { 200: z.object({ ok: z.boolean() }) },
});
const misbehave = defineRoute({
  operationId: 'misbehave',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/misbehave',
  summary: 'Breaks its own contract',
  responses: { 200: z.object({ count: z.int() }) },
});
const reject = defineRoute({
  operationId: 'reject',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/reject',
  summary: 'Fails as expected',
  responses: { 200: z.object({ ok: z.boolean() }), 409: Problem },
});
const slow = defineRoute({
  operationId: 'slow',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/slow',
  summary: 'Takes a while',
  responses: { 200: z.object({ done: z.literal(true) }) },
});
const FIXTURE_ROUTES: readonly RouteContract[] = [echo, explode, misbehave, reject, slow];

@Controller()
class FixtureController {
  readonly #logger: Logger;

  constructor(@Inject(LOGGER) logger: Logger) {
    this.#logger = logger;
  }

  @Endpoint(echo)
  echo(@ContractInput() input: RouteInput<typeof echo>): RouteReplyBody<typeof echo, 200> {
    this.#logger.info({ event: 'echo.handled' }, 'echo');
    const result = {
      echoed: `${input.body.text.repeat(input.query.times)} ${input.params.name}`,
      internal: 'x',
    };
    return result;
  }

  @Endpoint(explode)
  explode(): never {
    throw new Error('database password is hunter2');
  }

  @Endpoint(misbehave)
  misbehave(): unknown {
    return { count: 'many' };
  }

  @Endpoint(reject)
  reject(): RouteReplyBody<typeof reject, 200> {
    return orProblem(
      err(appError('conflict', 'The handle is taken.', { meta: { field: 'handle' } })),
    );
  }

  @Endpoint(slow)
  async slow(): Promise<RouteReplyBody<typeof slow, 200>> {
    await sleep(300);
    return { done: true };
  }
}

@Module({ controllers: [FixtureController] })
class FixtureModule {}

@Controller()
class RogueController {
  @Get('/admin/v1/rogue')
  rogue(): string {
    return 'no contract';
  }
}

@Module({ controllers: [RogueController] })
class RogueModule {}

type Line = Record<string, unknown>;

interface Switch extends DependencyCheck {
  up: boolean;
}

function dependency(name: string, critical: boolean): Switch {
  return {
    name,
    critical,
    up: true,
    check(): Promise<void> {
      return this.up ? Promise.resolve() : Promise.reject(new Error(`${name} is down`));
    },
  };
}

interface Harness {
  readonly app: NestFastifyApplication;
  readonly database: Switch;
  readonly valkey: Switch;
  readonly logs: () => Line[];
}

const running: NestFastifyApplication[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()));
});

interface StartOptions {
  readonly modules?: readonly Type[];
  readonly contracts?: readonly RouteContract[];
  readonly source?: Record<string, string>;
}

async function start(options: StartOptions = {}): Promise<Harness> {
  const env = loadApiEnv({ envFile: 'missing.env', source: options.source ?? { APP_ENV: 'test' } });
  const chunks: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback): void {
      chunks.push(chunk.toString('utf8'));
      callback();
    },
  });
  const logger = createLogger({
    service: 'api',
    level: 'info',
    environment: 'test',
    version: '0',
    destination,
  });
  const database = dependency('database', true);
  const valkey = dependency('valkey', false);
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(env, logger), ...(options.modules ?? [FixtureModule])],
  })
    .overrideProvider(DATABASE_CONNECTION)
    .useValue({ db: {}, pool: {}, close: () => Promise.resolve() })
    .overrideProvider(VALKEY)
    .useValue({ connect: () => Promise.resolve(), quit: () => Promise.resolve(), status: 'ready' })
    .overrideProvider(READINESS_CHECKS)
    .useValue([database, valkey])
    .compile();
  const ids = createUuidV7Generator();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(ids), {
    ...NEST_HTTP_OPTIONS,
    logger: false,
  });
  await initHttpApp(app, {
    env,
    logger,
    ids,
    contracts: options.contracts ?? [...ROUTE_CONTRACTS, ...FIXTURE_ROUTES],
  });
  running.push(app);
  return {
    app,
    database,
    valkey,
    logs: () => chunks.map((chunk) => JSON.parse(chunk) as Line),
  };
}

const REQUEST_ID = /^req_[0-9a-z]{26}$/;

describe('the HTTP application', () => {
  describe('system routes', () => {
    it('answers liveness with a request identifier and without caching', async () => {
      const { app } = await start();

      const response = await app.inject({ method: 'GET', url: '/healthz' });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
      expect(response.headers['x-request-id']).toMatch(REQUEST_ID);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-type']).toMatch(/^application\/json/);
    });

    it('gives every request its own identifier', async () => {
      const { app } = await start();

      const first = await app.inject({ method: 'GET', url: '/healthz' });
      const second = await app.inject({ method: 'GET', url: '/healthz' });

      expect(first.headers['x-request-id']).not.toBe(second.headers['x-request-id']);
    });

    it('is ready when its dependencies are up', async () => {
      const { app } = await start();

      const response = await app.inject({ method: 'GET', url: '/readyz' });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        status: 'ready',
        checks: [
          { name: 'database', status: 'up', critical: true },
          { name: 'valkey', status: 'up', critical: false },
        ],
      });
    });

    it('stays ready, degraded, without Valkey', async () => {
      const { app, valkey } = await start();
      valkey.up = false;

      const response = await app.inject({ method: 'GET', url: '/readyz' });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ status: 'degraded' });
    });

    it('answers 503 with the readiness body when the database is down', async () => {
      const { app, database } = await start();
      database.up = false;

      const response = await app.inject({ method: 'GET', url: '/readyz' });

      expect(response.statusCode).toBe(503);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['x-request-id']).toMatch(REQUEST_ID);
      expect(response.json()).toMatchObject({ status: 'not_ready' });
    });

    it('answers 503 once shutdown has begun', async () => {
      const { app } = await start();
      app.get(ReadinessService).markShuttingDown();

      const response = await app.inject({ method: 'GET', url: '/readyz' });

      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ status: 'shutting_down', checks: [] });
    });

    it('reports its version', async () => {
      const { app } = await start();

      const response = await app.inject({ method: 'GET', url: '/version' });

      expect(response.json()).toEqual({ service: 'api', version: '0.0.0', commit: null });
    });
  });

  describe('contracts', () => {
    it('hands the handler its validated input and sends only the declared fields', async () => {
      const { app } = await start();

      const response = await app.inject({
        method: 'POST',
        url: '/admin/v1/echo/bob?times=2',
        payload: { text: 'hi', ignored: true },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ echoed: 'hihi bob' });
    });

    it('answers 422 with every invalid query and body field', async () => {
      const { app } = await start();

      const response = await app.inject({
        method: 'POST',
        url: '/admin/v1/echo/bob?times=9',
        payload: { text: '' },
      });
      const problem = response.json<Problem>();

      expect(response.statusCode).toBe(422);
      expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(problem).toMatchObject({
        type: `https://docs.${LOCAL_DEFAULTS.PLATFORM_DOMAIN}/errors/validation_error`,
        title: 'Validation failed',
        status: 422,
        code: 'validation_error',
        requestId: response.headers['x-request-id'],
      });
      expect(problem.errors.map(({ path }) => path)).toEqual(['times', 'text']);
    });

    it('answers 404 for a path parameter no resource can have', async () => {
      const { app } = await start();

      const response = await app.inject({
        method: 'POST',
        url: '/admin/v1/echo/Bob',
        payload: { text: 'hi' },
      });

      expect(response.statusCode).toBe(404);
      expect(response.json<Problem>().code).toBe('not_found');
    });

    it('answers an expected failure with its problem details', async () => {
      const { app } = await start();

      const response = await app.inject({ method: 'GET', url: '/admin/v1/reject' });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        code: 'conflict',
        detail: 'The handle is taken.',
        meta: { field: 'handle' },
      });
    });
  });

  describe('problem details', () => {
    it.each([
      ['an unknown route', 'GET', '/admin/v1/nothing', undefined, undefined, 404, 'not_found'],
      [
        'a method the route does not have',
        'GET',
        '/admin/v1/echo/bob',
        undefined,
        undefined,
        404,
        'not_found',
      ],
      [
        'malformed JSON',
        'POST',
        '/admin/v1/echo/bob',
        '{"text":',
        'application/json',
        400,
        'bad_request',
      ],
      [
        'a body that is not JSON',
        'POST',
        '/admin/v1/echo/bob',
        'text',
        'text/plain',
        415,
        'unsupported_media_type',
      ],
      [
        'a body above the limit',
        'POST',
        '/admin/v1/echo/bob',
        JSON.stringify({ text: 'x'.repeat(BODY_LIMIT_BYTES) }),
        'application/json',
        413,
        'payload_too_large',
      ],
    ] as const)(
      'answers %s with problem details',
      async (_, method, url, payload, contentType, status, code) => {
        const { app } = await start();

        const response = await app.inject({
          method,
          url,
          ...(payload === undefined ? {} : { payload }),
          ...(contentType === undefined ? {} : { headers: { 'content-type': contentType } }),
        });

        expect(response.statusCode).toBe(status);
        expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
        expect(response.json()).toMatchObject({
          status,
          code,
          requestId: response.headers['x-request-id'],
        });
      },
    );

    it('answers a defect with a bare internal error and logs it with the request identifier', async () => {
      const { app, logs } = await start();

      const response = await app.inject({ method: 'GET', url: '/admin/v1/explode' });

      expect(response.statusCode).toBe(500);
      expect(response.json()).toMatchObject({
        code: 'internal_error',
        detail: 'An unexpected error occurred.',
      });
      expect(response.body).not.toContain('hunter2');
      expect(response.body).not.toContain('http-app.test');
      const logged = logs().find((line) => line.event === 'http.unexpected_error');
      expect(logged).toMatchObject({ level: 'error', requestId: response.headers['x-request-id'] });
      expect(String((logged?.err as Line).stack)).toContain('http-app.test');
    });

    it('treats a response that breaks its contract as a defect', async () => {
      const { app, logs } = await start();

      const response = await app.inject({ method: 'GET', url: '/admin/v1/misbehave' });

      expect(response.statusCode).toBe(500);
      const logged = logs().find((line) => line.event === 'http.unexpected_error');
      expect(String((logged?.err as Line).message)).toContain(
        'misbehave: the 200 response does not match',
      );
    });
  });

  describe('logs', () => {
    it('writes one line per request, by route template, with the correlation identifiers', async () => {
      const { app, logs } = await start();

      const response = await app.inject({
        method: 'POST',
        url: '/admin/v1/echo/bob',
        payload: { text: 'hi' },
      });

      const request = logs().find((line) => line.event === 'http.request');
      expect(request).toMatchObject({
        level: 'info',
        method: 'POST',
        route: '/admin/v1/echo/:name',
        status: 200,
        requestId: response.headers['x-request-id'],
      });
      expect(request?.traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(request?.spanId).toMatch(/^[0-9a-f]{16}$/);
      expect(typeof request?.durationMs).toBe('number');
    });

    it('carries the correlation into the handler, after the body has been read', async () => {
      const { app, logs } = await start();

      const response = await app.inject({
        method: 'POST',
        url: '/admin/v1/echo/bob',
        payload: { text: 'hi' },
      });

      expect(logs().find((line) => line.event === 'echo.handled')).toMatchObject({
        requestId: response.headers['x-request-id'],
      });
    });

    it('continues the trace of the caller', async () => {
      const { app, logs } = await start();
      const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';

      await app.inject({
        method: 'GET',
        url: '/healthz',
        headers: { traceparent: `00-${traceId}-00f067aa0ba902b7-01` },
      });

      expect(logs().find((line) => line.event === 'http.request')?.traceId).toBe(traceId);
    });

    it('logs no route for an unknown address', async () => {
      const { app, logs } = await start();

      await app.inject({ method: 'GET', url: '/nothing?email=someone@example.com' });

      const request = logs().find((line) => line.event === 'http.request');
      expect(request).toMatchObject({ route: null, status: 404 });
      expect(JSON.stringify(logs())).not.toContain('someone@example.com');
    });
  });

  describe('reference UI', () => {
    it('serves the reference and its script outside production', async () => {
      const { app } = await start();

      const page = await app.inject({ method: 'GET', url: '/reference/' });
      const script = await app.inject({ method: 'GET', url: '/reference/js/scalar.js' });

      expect(page.statusCode).toBe(200);
      expect(page.headers['content-type']).toMatch(/^text\/html/);
      expect(page.body).toContain('System API');
      expect(script.statusCode).toBe(200);
    });

    it('does not exist in production', async () => {
      const { app } = await start({
        source: { ...LOCAL_DEFAULTS, APP_ENV: 'production', HOST: '0.0.0.0' },
      });

      const response = await app.inject({ method: 'GET', url: '/reference/' });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('start-up check', () => {
    it('refuses a contract without a handler', async () => {
      await expect(start({ modules: [], contracts: [...ROUTE_CONTRACTS, echo] })).rejects.toThrow(
        'echo (POST /admin/v1/echo/{name}) has no handler',
      );
    });

    it('refuses a handler whose contract is not registered', async () => {
      await expect(
        start({ contracts: [...ROUTE_CONTRACTS, echo, explode, misbehave, reject] }),
      ).rejects.toThrow('FixtureController.slow is bound to slow, which is not in ROUTE_CONTRACTS');
    });

    it('refuses a route without a contract', async () => {
      await expect(start({ modules: [RogueModule], contracts: ROUTE_CONTRACTS })).rejects.toThrow(
        'GET /admin/v1/rogue is not bound to a contract',
      );
    });
  });

  describe('shutdown', () => {
    it('finishes the requests in flight before it closes', async () => {
      const { app } = await start();
      await app.listen({ host: '127.0.0.1', port: 0 });
      const url = await app.getUrl();
      running.splice(running.indexOf(app), 1);

      const inFlight = fetch(`${url.replace('[::1]', '127.0.0.1')}/admin/v1/slow`);
      await sleep(100);
      await app.close();
      const response = await inFlight;

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ done: true });
    });
  });
});
