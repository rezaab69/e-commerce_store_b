import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import { Controller, Get, Inject, Module, type Type } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  defineRoute,
  type Permission,
  Problem,
  StoreId,
  ROUTE_CONTRACTS,
  type RouteContract,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import {
  type AppError,
  appError,
  createUuidV7Generator,
  encodeTypeId,
  err,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';
import type { ErrorReport, ErrorReporter } from '@sb/telemetry';
import type { Logger } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { testTelemetry } from '../../../test/telemetry.ts';
import { AppModule } from '../../app.module.ts';
import { fakeValkey } from '../../test-support/fake-valkey.ts';
import { loadApiEnv, LOCAL_DEFAULTS } from '../../env.ts';
import type { AuditEntry } from '../audit/audit-log.ts';
import { noteAudit } from '../audit/audit-notes.ts';
import { StoreAuditTrail } from '../audit/store-audit-trail.ts';
import { type DependencyCheck, ReadinessService } from '../health/readiness.ts';
import { annotateCorrelation } from '../correlation.ts';
import { createLogger } from '../logging/logger.ts';
import { UnitOfWork } from '../database/unit-of-work.ts';
import type { StoreAccess, StoreContext, StoreRequest } from '../tenant/store-context.ts';
import { DATABASE_CONNECTION, LOGGER, READINESS_CHECKS, STORE_ACCESS, VALKEY } from '../tokens.ts';
import { ContractInput, CurrentStore, Endpoint } from './endpoint.ts';
import {
  BODY_LIMIT_BYTES,
  createFastifyAdapter,
  initHttpApp,
  NEST_HTTP_OPTIONS,
} from './http-app.ts';
import { orProblem } from './problem-filter.ts';

/** What a browser on the admin's origin sends with a change (security §6.3). */
const BROWSER = { origin: 'http://localhost:5173', 'x-requested-with': 'fetch' };

// Fixture routes for the cases the system routes do not exercise.
const echo = defineRoute({
  operationId: 'echo',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/echo/{name}',
  summary: 'Echo',
  permission: 'account',
  audit: 'echo.changed',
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
  permission: 'account',
  responses: { 200: z.object({ ok: z.boolean() }) },
});
const misbehave = defineRoute({
  operationId: 'misbehave',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/misbehave',
  summary: 'Breaks its own contract',
  permission: 'account',
  responses: { 200: z.object({ count: z.int() }) },
});
const reject = defineRoute({
  operationId: 'reject',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/reject',
  summary: 'Fails as expected',
  permission: 'account',
  responses: { 200: z.object({ ok: z.boolean() }), 409: Problem },
});
/** Resolved by the slow handler when it starts, so a test can close the app mid-request. */
let slowStarted = Promise.withResolvers<undefined>();

const slow = defineRoute({
  operationId: 'slow',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/slow',
  summary: 'Takes a while',
  permission: 'account',
  responses: { 200: z.object({ done: z.literal(true) }) },
});
const identify = defineRoute({
  operationId: 'identify',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/identify',
  summary: 'Learns its store and actor',
  permission: 'account',
  responses: { 200: z.object({ ok: z.boolean() }) },
});
const leak = defineRoute({
  operationId: 'leak',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/leak',
  summary: 'Logs personal data and fails a query with it',
  permission: 'account',
  audit: 'leak.changed',
  body: z.object({ email: z.string(), password: z.string() }),
  responses: { 200: z.object({ ok: z.boolean() }) },
});
const probeStore = defineRoute({
  operationId: 'probeStore',
  surface: 'admin',
  method: 'PATCH',
  path: '/admin/v1/stores/{storeId}/probe',
  summary: 'Learns its store',
  permission: 'store:manage',
  audit: 'store.changed',
  params: z.object({ storeId: StoreId }),
  body: z.object({ note: z.string().min(1) }),
  responses: {
    200: z.object({ storeId: z.string(), actor: z.string() }),
    401: Problem,
    403: Problem,
    404: Problem,
    422: Problem,
  },
});
const FIXTURE_ROUTES: readonly RouteContract[] = [
  echo,
  explode,
  misbehave,
  reject,
  slow,
  identify,
  leak,
  probeStore,
];

const STORE_ID = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f';
const MEMBER = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;
const MEMBER_COOKIE = 'sb_session=member';
/** A member whose role may read the store but not manage it. */
const READER_COOKIE = 'sb_session=reader';
const STRANGER_COOKIE = 'sb_session=stranger';

/** Store access by cookie, as the tenancy module decides it: a member, a stranger, no session. */
class FakeStoreAccess implements StoreAccess {
  readonly asked: Uuid[] = [];

  resolve(request: StoreRequest, storeId: Uuid): Promise<Result<StoreContext, AppError>> {
    this.asked.push(storeId);
    const { cookie } = request.headers;
    if (cookie === undefined) return Promise.resolve(err(appError('unauthenticated', 'Sign in.')));
    if (cookie !== MEMBER_COOKIE && cookie !== READER_COOKIE) {
      return Promise.resolve(err(notFoundError('Store')));
    }
    const permissions = new Set<Permission>(
      cookie === MEMBER_COOKIE ? ['store:read', 'store:manage'] : ['store:read'],
    );
    return Promise.resolve(
      ok({
        storeId,
        actor: {
          kind: 'user',
          userId: MEMBER,
          organizationRole: 'owner',
          storeRoleId: null,
          permissions,
        },
      }),
    );
  }
}

/** A unit of work that records whether each unit committed or rolled back, and its audit entries. */
class FakeUnits {
  readonly outcomes: string[] = [];
  readonly audited: AuditEntry[] = [];

  /** The store's audit trail, writing into the unit as the real one does. */
  readonly trail = {
    record: (entry: AuditEntry): Promise<void> => {
      this.audited.push(entry);
      this.outcomes.push(`audited ${entry.action}`);
      return Promise.resolve();
    },
  };

  async run<T>(context: StoreContext, fn: () => Promise<T>): Promise<T> {
    try {
      const result = await fn();
      this.outcomes.push(`committed ${context.storeId}`);
      return result;
    } catch (error) {
      this.outcomes.push(`rolled back ${context.storeId}`);
      throw error;
    }
  }
}

/** An error shaped as drizzle-orm 0.45 throws it, caused by a pg error quoting the row. */
class DrizzleQueryError extends Error {
  readonly params: unknown[];

  constructor(params: unknown[]) {
    super(`Failed query: insert into "users" ("email") values ($1)\nparams: ${params.join(',')}`);
    this.params = params;
    this.cause = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
      detail: `Key (email)=(${String(params[0])}) already exists.`,
    });
  }
}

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
    slowStarted.resolve(undefined);
    await sleep(300);
    return { done: true };
  }

  @Endpoint(identify)
  identify(): RouteReplyBody<typeof identify, 200> {
    annotateCorrelation({ storeId: STORE_ID, actorId: 'usr_1' });
    this.#logger.info({ event: 'identify.handled' }, 'identified');
    return { ok: true };
  }

  @Endpoint(probeStore)
  probeStore(
    @CurrentStore() store: StoreContext,
    @ContractInput() input: RouteInput<typeof probeStore>,
  ): RouteReplyBody<typeof probeStore, 200> {
    if (input.body.note === 'fail') throw new Error('the handler failed');
    noteAudit({ note: input.body.note });
    this.#logger.info({ event: 'probe.handled' }, 'probed');
    return { storeId: store.storeId, actor: store.actor.kind };
  }

  @Endpoint(leak)
  leak(@ContractInput() input: RouteInput<typeof leak>): never {
    // Careless code: the whole body goes to the log, and a failed query quotes the email.
    this.#logger.info({ event: 'leak.body', body: input.body }, 'body');
    throw new DrizzleQueryError([input.body.email]);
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
  readonly access: FakeStoreAccess;
  readonly units: FakeUnits;
}

const running: NestFastifyApplication[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()));
});

interface StartOptions {
  readonly modules?: readonly Type[];
  readonly contracts?: readonly RouteContract[];
  readonly source?: Record<string, string>;
  readonly errors?: ErrorReporter;
}

interface Report {
  readonly error: unknown;
  readonly details: ErrorReport | undefined;
}

/** An error reporter that keeps what it is given. */
function recordingReporter(): ErrorReporter & { readonly reports: Report[] } {
  const reports: Report[] = [];
  return {
    reports,
    report: (error, details) => {
      reports.push({ error, details });
    },
    flush: () => Promise.resolve(true),
  };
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
  const access = new FakeStoreAccess();
  const units = new FakeUnits();
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.forRoot(env, logger, options.errors),
      ...(options.modules ?? [FixtureModule]),
    ],
  })
    .overrideProvider(DATABASE_CONNECTION)
    .useValue({ db: {}, pool: {}, close: () => Promise.resolve() })
    .overrideProvider(VALKEY)
    .useValue(fakeValkey())
    .overrideProvider(READINESS_CHECKS)
    .useValue([database, valkey])
    .overrideProvider(STORE_ACCESS)
    .useValue(access)
    .overrideProvider(UnitOfWork)
    .useValue(units)
    .overrideProvider(StoreAuditTrail)
    .useValue(units.trail)
    .compile();
  const ids = createUuidV7Generator();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest declares its options as a class; an object literal is its documented form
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
    access,
    units,
  };
}

const REQUEST_ID = /^req_[0-9a-z]{26}$/;

// Every test builds the whole application, and the first one also loads it: over three seconds on
// a busy CI machine, too close to the default limit of five.
vi.setConfig({ testTimeout: 20_000 });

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
        headers: BROWSER,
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
        headers: BROWSER,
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
        headers: BROWSER,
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

  describe('store routes (P1.3.1, P1.3.6)', () => {
    const probe = (storeId: string = encodeTypeId('store', STORE_ID as Uuid)): string =>
      `/admin/v1/stores/${storeId}/probe`;

    it('runs a member’s request in a unit of work of the store, with its context', async () => {
      const { app, units } = await start();

      const response = await app.inject({
        method: 'PATCH',
        url: probe(),
        headers: { ...BROWSER, cookie: MEMBER_COOKIE },
        payload: { note: 'hello' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ storeId: STORE_ID, actor: 'user' });
      expect(units.outcomes).toEqual(['audited store.changed', `committed ${STORE_ID}`]);
    });

    it('records the route’s audit entry in the unit of work, with the handler’s notes (P1.5.1)', async () => {
      const { app, units } = await start();

      await app.inject({
        method: 'PATCH',
        url: probe(),
        headers: { ...BROWSER, cookie: MEMBER_COOKIE },
        payload: { note: 'hello' },
      });

      expect(units.audited).toEqual([
        {
          action: 'store.changed',
          actor: { type: 'user', id: MEMBER },
          resourceType: 'store',
          resourceId: STORE_ID,
          summary: { fields: ['note'], note: 'hello' },
          occurredAt: expect.any(Date) as unknown,
        },
      ]);
    });

    it.each([
      ['no session', undefined, 401, 'unauthenticated'],
      ['a stranger', STRANGER_COOKIE, 404, 'not_found'],
    ])(
      'answers %s before validating the input, without running the handler',
      async (_, cookie, status, code) => {
        const { app, units } = await start();

        const response = await app.inject({
          method: 'PATCH',
          url: probe(),
          headers: { ...BROWSER, ...(cookie === undefined ? {} : { cookie }) },
          payload: { note: '' },
        });

        expect(response.statusCode).toBe(status);
        expect(response.json()).toMatchObject({ code });
        expect(units.outcomes).toEqual([]);
      },
    );

    it('answers 403 to a member without the route’s permission, before validating the input', async () => {
      const { app, units } = await start();

      const response = await app.inject({
        method: 'PATCH',
        url: probe(),
        headers: { ...BROWSER, cookie: READER_COOKIE },
        payload: { note: '' },
      });

      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({
        code: 'forbidden',
        meta: { permission: 'store:manage' },
      });
      expect(units.outcomes).toEqual([]);
    });

    it('answers 404 to a malformed store identifier without looking the caller up', async () => {
      const { app, access } = await start();

      const response = await app.inject({
        method: 'PATCH',
        url: probe('prod_01jcz7m3k8e4rt5v6w7x8y9zab'),
        headers: { ...BROWSER, cookie: MEMBER_COOKIE },
        payload: { note: 'hello' },
      });

      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: 'not_found' });
      expect(access.asked).toEqual([]);
    });

    it('validates a member’s input before opening the unit', async () => {
      const { app, units } = await start();

      const response = await app.inject({
        method: 'PATCH',
        url: probe(),
        headers: { ...BROWSER, cookie: MEMBER_COOKIE },
        payload: { note: '' },
      });

      expect(response.statusCode).toBe(422);
      expect(units.outcomes).toEqual([]);
    });

    it('rolls the unit back when the handler fails', async () => {
      const { app, units } = await start();

      const response = await app.inject({
        method: 'PATCH',
        url: probe(),
        headers: { ...BROWSER, cookie: MEMBER_COOKIE },
        payload: { note: 'fail' },
      });

      expect(response.statusCode).toBe(500);
      expect(units.outcomes).toEqual([`rolled back ${STORE_ID}`]);
      expect(units.audited).toEqual([]);
    });

    it('leaves routes outside every store alone', async () => {
      const { app, access, units } = await start();

      await app.inject({
        method: 'POST',
        headers: BROWSER,
        url: '/admin/v1/echo/ada',
        payload: { text: 'hi' },
      });

      expect(access.asked).toEqual([]);
      expect(units.outcomes).toEqual([]);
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
          headers: {
            ...BROWSER,
            ...(contentType === undefined ? {} : { 'content-type': contentType }),
          },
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
        headers: BROWSER,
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
        headers: BROWSER,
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

  describe('telemetry', () => {
    beforeEach(() => {
      testTelemetry().reset();
    });

    function serverSpans(): ReturnType<ReturnType<typeof testTelemetry>['spans']> {
      return testTelemetry()
        .spans()
        .filter((span) => span.kind === SpanKind.SERVER);
    }

    it('records each request as a server span named by its route, continuing the caller’s trace', async () => {
      const { app, logs } = await start();
      const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';

      const response = await app.inject({
        method: 'POST',
        url: '/admin/v1/echo/bob?times=2',
        payload: { text: 'hi' },
        headers: { ...BROWSER, traceparent: `00-${traceId}-00f067aa0ba902b7-01` },
      });

      const [span] = serverSpans();
      expect(span).toMatchObject({
        name: 'POST /admin/v1/echo/:name',
        attributes: {
          'http.request.method': 'POST',
          'http.route': '/admin/v1/echo/:name',
          'http.response.status_code': 200,
          'sb.request.id': response.headers['x-request-id'],
        },
      });
      expect(span?.spanContext().traceId).toBe(traceId);
      expect(span?.parentSpanContext?.spanId).toBe('00f067aa0ba902b7');
      expect(span?.status.code).toBe(SpanStatusCode.UNSET);
      // Neither the path nor the query string is recorded: they can carry identifiers and tokens.
      expect(JSON.stringify(span?.attributes)).not.toMatch(/bob|times/);
      expect(logs().find((line) => line.event === 'http.request')).toMatchObject({
        traceId,
        spanId: span?.spanContext().spanId,
      });
    });

    it('marks a server error on its span and reports the defect once, with its route and trace', async () => {
      const errors = recordingReporter();
      const { app } = await start({ errors });

      const response = await app.inject({ method: 'GET', url: '/admin/v1/explode' });

      const [span] = serverSpans();
      expect(span?.status.code).toBe(SpanStatusCode.ERROR);
      expect(span?.attributes).toMatchObject({
        'http.response.status_code': 500,
        'error.type': '500',
      });
      expect(span?.events.map(({ name }) => name)).toEqual(['exception']);
      expect(errors.reports).toHaveLength(1);
      expect(errors.reports[0]?.details).toEqual({
        tags: {
          route: '/admin/v1/explode',
          method: 'GET',
          requestId: response.headers['x-request-id'],
          storeId: undefined,
        },
        traceId: span?.spanContext().traceId,
        spanId: span?.spanContext().spanId,
      });
    });

    it('reports no expected failure and leaves client errors unmarked', async () => {
      const errors = recordingReporter();
      const { app } = await start({ errors });

      await app.inject({ method: 'GET', url: '/admin/v1/reject' });
      await app.inject({ method: 'GET', url: '/admin/v1/nothing' });

      expect(errors.reports).toEqual([]);
      expect(serverSpans().map(({ name, status }) => [name, status.code])).toEqual([
        ['GET /admin/v1/reject', SpanStatusCode.UNSET],
        ['GET', SpanStatusCode.UNSET],
      ]);
    });

    it('names the store and actor on the log lines that follow and on the span', async () => {
      const { app, logs } = await start();

      await app.inject({ method: 'GET', url: '/admin/v1/identify' });

      for (const event of ['identify.handled', 'http.request']) {
        expect(logs().find((line) => line.event === event)).toMatchObject({
          storeId: STORE_ID,
          actorId: 'usr_1',
        });
      }
      expect(serverSpans()[0]?.attributes).toMatchObject({
        'sb.store.id': STORE_ID,
        'sb.actor.id': 'usr_1',
      });
    });

    it('names the member acting on a store route as the actor', async () => {
      const { app, logs } = await start();

      await app.inject({
        method: 'PATCH',
        url: `/admin/v1/stores/${encodeTypeId('store', STORE_ID as Uuid)}/probe`,
        headers: { ...BROWSER, cookie: MEMBER_COOKIE },
        payload: { note: 'hello' },
      });

      expect(logs().find((line) => line.event === 'probe.handled')).toMatchObject({
        actorId: encodeTypeId('usr', MEMBER),
      });
    });

    it('counts requests by route and status', async () => {
      const { app } = await start();

      await app.inject({ method: 'GET', url: '/healthz' });
      await app.inject({ method: 'GET', url: '/healthz' });

      const durations = (await testTelemetry().metrics())
        .at(-1)
        ?.scopeMetrics.flatMap(({ metrics }) => metrics)
        .find(({ descriptor }) => descriptor.name === 'http.server.request.duration');
      expect(
        durations?.dataPoints.find(({ attributes }) => attributes['http.route'] === '/healthz'),
      ).toMatchObject({
        attributes: { 'http.request.method': 'GET', 'http.response.status_code': 200 },
        value: { count: expect.any(Number) as unknown },
      });
    });
  });

  describe('redaction', () => {
    it('keeps credentials and personal data out of every log line and exported span', async () => {
      testTelemetry().reset();
      const errors = recordingReporter();
      const { app, logs } = await start({ errors });
      const secrets = ['token-secret-1', 'cookie-secret-2', 'ana@example.com', 'password-secret-3'];

      const response = await app.inject({
        method: 'POST',
        url: '/admin/v1/leak?email=ana@example.com',
        headers: {
          ...BROWSER,
          authorization: 'Bearer token-secret-1',
          cookie: 'sid=cookie-secret-2',
        },
        payload: { email: 'ana@example.com', password: 'password-secret-3' },
      });

      expect(response.statusCode).toBe(500);
      const written = JSON.stringify(logs());
      const exported = JSON.stringify(
        testTelemetry()
          .spans()
          .map(({ name, attributes, events, status }) => ({ name, attributes, events, status })),
      );
      for (const secret of secrets) {
        expect(written).not.toContain(secret);
        expect(exported).not.toContain(secret);
      }
      expect(logs().find((line) => line.event === 'leak.body')).toMatchObject({
        body: { email: '[redacted]', password: '[redacted]' },
      });
      expect(logs().find((line) => line.event === 'http.unexpected_error')).toMatchObject({
        err: { type: 'DrizzleQueryError', cause: { code: '23505' } },
      });
      // The defect is reported; the reporter reduces it before sending (@sb/telemetry's tests).
      expect(errors.reports).toHaveLength(1);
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
        source: {
          ...LOCAL_DEFAULTS,
          APP_ENV: 'production',
          HOST: '0.0.0.0',
          // The stand-in for local domains is refused there.
          DOMAIN_PROVIDER: 'edge',
        },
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

      slowStarted = Promise.withResolvers<undefined>();
      const inFlight = fetch(`${url.replace('[::1]', '127.0.0.1')}/admin/v1/slow`);
      // Closes once the handler runs, not after a guessed delay: on a loaded machine the request
      // could otherwise arrive after the server stopped accepting connections.
      await slowStarted.promise;
      await app.close();
      const response = await inFlight;

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ done: true });
    });
  });
});
