// The request pipeline's platform concerns (P1-WP6) over HTTP, with fake connections: security
// headers, cross-origin rules and request forgery (security §6.2–6.3), rate limits (API design §8),
// idempotency keys and optimistic concurrency (API design §6.2).
import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';

import { Controller, Module } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  cacheTags,
  checkResponse,
  defineRoute,
  findRouteContract,
  type Permission,
  Problem,
  ROUTE_CONTRACTS,
  type RouteContract,
  type RouteInput,
  type RouteReplyBody,
  StoreId,
  versionConflictOf,
} from '@sb/contracts';
import {
  type AppError,
  appError,
  createUuidV7Generator,
  encodeTypeId,
  err,
  manualClock,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { BROWSER_HEADERS } from '../../../test/browser.ts';
import { AppModule } from '../../app.module.ts';
import { fakeValkey } from '../../test-support/fake-valkey.ts';
import { loadApiEnv } from '../../env.ts';
import { StoreAuditTrail } from '../audit/store-audit-trail.ts';
import { UnitOfWork } from '../database/unit-of-work.ts';
import { createLogger } from '../logging/logger.ts';
import { type ApiClients, bearerTokenOf } from '../tenant/api-clients.ts';
import type { StoreAccess, StoreContext, StoreRequest } from '../tenant/store-context.ts';
import {
  API_CLIENTS,
  CLOCK,
  DATABASE_CONNECTION,
  IDEMPOTENCY_STORE,
  READINESS_CHECKS,
  STORE_ACCESS,
  STOREFRONT_ACCESS,
  VALKEY,
} from '../tokens.ts';
import type {
  StorefrontAccess,
  StorefrontCaller,
  StorefrontClient,
  StorefrontRequest,
} from '../tenant/storefront-context.ts';
import { versionConflict } from './concurrency.ts';
import { type Cacheable, cacheable } from './cacheable.ts';
import { ContractInput, CurrentStorefront, Endpoint } from './endpoint.ts';
import { createFastifyAdapter, initHttpApp, NEST_HTTP_OPTIONS } from './http-app.ts';
import {
  type IdempotencyClaim,
  type IdempotencyRecord,
  type IdempotencyStore,
  requestHashOf,
  type StoredResponse,
} from './idempotency.ts';

const Submission = z.object({ id: z.string(), text: z.string(), handled: z.int() });
const Note = z.object({ text: z.string(), version: z.int() });

const ping = defineRoute({
  operationId: 'ping',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/ping',
  summary: 'Answers',
  permission: 'account',
  responses: { 200: z.object({ ok: z.literal(true) }) },
});
const submit = defineRoute({
  operationId: 'submit',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/submissions',
  summary: 'Submits a text',
  permission: 'account',
  audit: 'submission.created',
  body: z.object({ text: z.string() }),
  responses: { 201: Submission },
});
const createProbe = defineRoute({
  operationId: 'createProbe',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/probes',
  summary: 'Creates a probe in a store',
  permission: 'store:manage',
  audit: 'probe.created',
  idempotency: 'required',
  params: z.object({ storeId: StoreId }),
  body: z.object({ text: z.string() }),
  responses: { 201: Submission, 401: Problem, 403: Problem, 404: Problem },
});
const getNote = defineRoute({
  operationId: 'getNote',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/notes/current',
  summary: 'Reads the note',
  permission: 'account',
  versioned: true,
  responses: { 200: Note },
});
const putNote = defineRoute({
  operationId: 'putNote',
  surface: 'admin',
  method: 'PUT',
  path: '/admin/v1/notes/current',
  summary: 'Replaces the note',
  permission: 'account',
  audit: 'note.updated',
  versioned: true,
  body: z.object({ text: z.string() }),
  responses: { 200: Note, 412: versionConflictOf(Note) },
});
const readShelf = defineRoute({
  operationId: 'readShelf',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/shelf',
  summary: 'Reads the shelf',
  cacheable: true,
  query: z.object({ draft: z.stringbool().default(false) }),
  responses: {
    200: z.object({ note: z.string(), store: z.string() }),
    401: Problem,
    403: Problem,
    404: Problem,
  },
});
const readOldProbe = defineRoute({
  operationId: 'readOldProbe',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/old-probe',
  summary: 'Reads the probe, as it was once read',
  permission: 'store:read',
  deprecated: { since: '2026-12-01', sunset: '2027-12-01', replacedBy: 'getNote' },
  params: z.object({ storeId: StoreId }),
  responses: { 200: Note, 401: Problem, 403: Problem, 404: Problem },
});
const FIXTURES: readonly RouteContract[] = [
  ping,
  submit,
  createProbe,
  readOldProbe,
  getNote,
  putNote,
  readShelf,
];
const CONTRACTS: readonly RouteContract[] = [...ROUTE_CONTRACTS, ...FIXTURES];

const STORE = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid;
const STORE_PATH = `/admin/v1/stores/${encodeTypeId('store', STORE)}/probes`;
const MEMBER = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;
const SESSION = '__Host-sb_session=member-token';

/** What the fixtures did, for the tests to look at. */
interface World {
  handled: number;
  note: { text: string; version: number };
  readonly events: string[];
}

let world: World;

@Controller()
class FixtureController {
  @Endpoint(ping)
  ping(): RouteReplyBody<typeof ping, 200> {
    return { ok: true };
  }

  @Endpoint(submit)
  submit(@ContractInput() input: RouteInput<typeof submit>): RouteReplyBody<typeof submit, 201> {
    world.handled += 1;
    return { id: `sub_${String(world.handled)}`, text: input.body.text, handled: world.handled };
  }

  @Endpoint(createProbe)
  createProbe(
    @ContractInput() input: RouteInput<typeof createProbe>,
  ): RouteReplyBody<typeof createProbe, 201> {
    world.handled += 1;
    world.events.push('handled');
    if (input.body.text === 'fail') throw new Error('the handler failed');
    return { id: `prb_${String(world.handled)}`, text: input.body.text, handled: world.handled };
  }

  @Endpoint(readOldProbe)
  readOldProbe(): RouteReplyBody<typeof readOldProbe, 200> {
    return world.note;
  }

  @Endpoint(getNote)
  getNote(): RouteReplyBody<typeof getNote, 200> {
    return world.note;
  }

  @Endpoint(putNote)
  putNote(@ContractInput() input: RouteInput<typeof putNote>): RouteReplyBody<typeof putNote, 200> {
    if (input.expectedVersion !== world.note.version) {
      // A field the contract does not declare must not reach the client.
      versionConflict({ ...world.note, secret: 'internal' });
    }
    world.note = { text: input.body.text, version: world.note.version + 1 };
    return world.note;
  }
}

@Controller()
class ShelfController {
  @Endpoint(readShelf)
  read(
    @CurrentStorefront() { context, profile }: StorefrontCaller,
    @ContractInput() { query }: RouteInput<typeof readShelf>,
  ): Cacheable<RouteReplyBody<typeof readShelf, 200>> {
    // A field the contract does not declare must not reach the client.
    const body = { note: world.note.text, store: context.storeId, secret: profile.name };
    return cacheable(body, {
      tags: [cacheTags.store('s1'), cacheTags.product('p1')],
      freshness: query.draft ? 'never' : 'tagged',
    });
  }
}

const KNOWN_KEY = 'pk_known';

/** Knows one publishable key, and one service token. */
class FakeStorefrontAccess implements StorefrontAccess {
  identify({ headers }: StorefrontRequest): StorefrontClient | null {
    if (headers.authorization === 'Bearer valid') return { kind: 'first_party', store: 'store_a' };
    return headers['x-publishable-key'] === KNOWN_KEY ? { kind: 'headless', storeId: STORE } : null;
  }

  resolve(request: StorefrontRequest): Promise<Result<StorefrontCaller, AppError>> {
    const client = this.identify(request);
    if (client === null) return Promise.resolve(err(appError('unauthenticated', 'No key.')));
    return Promise.resolve(
      ok({
        context: { storeId: STORE, actor: { kind: 'storefront', client: client.kind } },
        profile: {
          id: STORE,
          handle: 'lamps',
          name: 'Lamps',
          status: 'active',
          countryCode: 'DE',
          currencyCode: 'EUR',
          defaultLocale: 'de',
          timezone: 'Europe/Berlin',
          primaryDomain: 'lamps.stores.localhost',
        },
        previewThemeId: null,
        ownOrigins: [],
      }),
    );
  }
}

@Module({ controllers: [FixtureController, ShelfController] })
class FixtureModule {}

const API_TOKEN = 'sbt_a-program';
const PROGRAM = '0193a9c4-1a2b-7c3d-8e4f-000000000002' as Uuid;
/** The tokens let in since the test began, as the apps module remembers them. */
const knownPrograms = new Set<string>();

const apiClients: ApiClients = {
  identify: ({ headers }) =>
    knownPrograms.has(bearerTokenOf(headers.authorization) ?? '')
      ? { storeId: STORE, tokenId: PROGRAM, isApp: false }
      : null,
  record: ({ tokenId }, route, status) => {
    world.events.push(
      `${tokenId === PROGRAM ? 'program' : '?'} ${route.operationId} ${String(status)}`,
    );
  },
};

class FakeStoreAccess implements StoreAccess {
  resolve(request: StoreRequest, storeId: Uuid): Promise<Result<StoreContext, AppError>> {
    if (request.headers.authorization === `Bearer ${API_TOKEN}`) {
      knownPrograms.add(API_TOKEN);
      return Promise.resolve(
        ok({
          storeId,
          actor: {
            kind: 'app',
            tokenId: PROGRAM,
            permissions: new Set<Permission>(['store:read', 'store:manage']),
          },
        }),
      );
    }
    if (request.headers.cookie !== SESSION) {
      return Promise.resolve(err(appError('unauthenticated', 'Sign in.')));
    }
    return Promise.resolve(
      ok({
        storeId,
        actor: {
          kind: 'user',
          userId: MEMBER,
          organizationRole: 'owner',
          storeRoleId: null,
          permissions: new Set<Permission>(['store:read', 'store:manage']),
        },
      }),
    );
  }
}

/** Records the units' commits and rollbacks among the world's events. */
const units = {
  open: false,
  async run<T>(_context: StoreContext, fn: () => Promise<T>): Promise<T> {
    units.open = true;
    try {
      const result = await fn();
      world.events.push('committed');
      return result;
    } catch (error) {
      world.events.push('rolled back');
      throw error;
    } finally {
      units.open = false;
    }
  },
};

/** Keys in memory, as the PostgreSQL store keeps them; notes whether a write joined a unit. */
class FakeKeys implements IdempotencyStore {
  readonly records = new Map<string, IdempotencyRecord>();

  claim({
    scope,
    key,
    requestHash,
  }: IdempotencyClaim): Promise<{ record: IdempotencyRecord | null }> {
    const existing = this.records.get(`${scope} ${key}`);
    if (existing !== undefined) return Promise.resolve({ record: existing });
    this.records.set(`${scope} ${key}`, {
      requestHash,
      status: 'in_progress',
      responseStatus: null,
      responseBody: null,
    });
    world.events.push('claimed');
    return Promise.resolve({ record: null });
  }

  complete(scope: string, key: string, response: StoredResponse): Promise<void> {
    const record = this.records.get(`${scope} ${key}`);
    if (record !== undefined) {
      this.records.set(`${scope} ${key}`, {
        ...record,
        status: 'completed',
        responseStatus: response.status,
        responseBody: response.body,
      });
    }
    world.events.push(units.open ? 'stored in the unit' : 'stored');
    return Promise.resolve();
  }

  release(scope: string, key: string): Promise<void> {
    this.records.delete(`${scope} ${key}`);
    world.events.push('released');
    return Promise.resolve();
  }
}

const running: NestFastifyApplication[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()));
});

async function start(): Promise<{ app: NestFastifyApplication; keys: FakeKeys }> {
  knownPrograms.clear();
  world = { handled: 0, note: { text: 'first', version: 3 }, events: [] };
  const env = loadApiEnv({ envFile: 'missing.env', source: { APP_ENV: 'test' } });
  const logger = createLogger({
    service: 'api',
    level: 'silent',
    environment: 'test',
    version: '0',
    destination: new Writable({
      write: (_chunk, _encoding, callback) => {
        callback();
      },
    }),
  });
  const keys = new FakeKeys();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(env, logger), FixtureModule],
  })
    .overrideProvider(DATABASE_CONNECTION)
    .useValue({ db: {}, pool: {}, close: () => Promise.resolve() })
    .overrideProvider(VALKEY)
    .useValue(fakeValkey())
    .overrideProvider(READINESS_CHECKS)
    .useValue([])
    .overrideProvider(STORE_ACCESS)
    .useValue(new FakeStoreAccess())
    .overrideProvider(API_CLIENTS)
    .useValue(apiClients)
    .overrideProvider(STOREFRONT_ACCESS)
    .useValue(new FakeStorefrontAccess())
    .overrideProvider(UnitOfWork)
    .useValue(units)
    .overrideProvider(StoreAuditTrail)
    .useValue({ record: (): Promise<void> => Promise.resolve() })
    .overrideProvider(IDEMPOTENCY_STORE)
    .useValue(keys)
    // A clock that stands still: no bucket refills during a test.
    .overrideProvider(CLOCK)
    .useValue(manualClock('2026-12-08T10:00:00.000Z'))
    .compile();
  const ids = createUuidV7Generator();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest declares its options as a class; an object literal is its documented form
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(ids), {
    ...NEST_HTTP_OPTIONS,
    logger: false,
  });
  await initHttpApp(app, { env, logger, ids, contracts: CONTRACTS });
  running.push(app);
  return { app, keys };
}

/** Every response must match its route's contract (P1.6.6). */
function expectContract(method: string, url: string, response: LightMyRequestResponse): void {
  const route = findRouteContract(CONTRACTS, method, url.split('?')[0] ?? url);
  if (route === undefined) return;
  const etag = response.headers.etag;
  expect(
    checkResponse(route, {
      status: response.statusCode,
      contentType: response.headers['content-type']?.toString() ?? null,
      etag: typeof etag === 'string' ? etag : null,
      body: response.body === '' ? undefined : (JSON.parse(response.body) as unknown),
    }),
  ).toEqual([]);
}

async function send(
  app: NestFastifyApplication,
  method: 'GET' | 'POST' | 'PUT' | 'OPTIONS',
  url: string,
  headers: Record<string, string> = {},
  payload?: object,
): Promise<LightMyRequestResponse> {
  const response = await app.inject({
    method,
    url,
    headers,
    ...(payload === undefined ? {} : { payload }),
  });
  if (method !== 'OPTIONS') expectContract(method, url, response);
  return response;
}

const CHANGE = { ...BROWSER_HEADERS, cookie: SESSION };

// Every test starts an API of its own, which takes seconds on a busy runner.
vi.setConfig({ testTimeout: 20_000 });

describe('security headers (security §6.2)', () => {
  it('come with every response, a refusal and an unknown address included', async () => {
    const { app } = await start();

    for (const response of [
      await send(app, 'GET', '/admin/v1/ping'),
      await send(app, 'GET', '/healthz'),
      await send(app, 'GET', '/admin/v1/nowhere'),
      await send(app, 'POST', '/admin/v1/submissions', {}, { text: 'x' }),
    ]) {
      expect(response.headers).toMatchObject({
        'strict-transport-security': 'max-age=63072000; includeSubDomains',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      });
      expect(response.headers['permissions-policy']).toContain('camera=()');
    }
  });

  it('leave the reference page its scripts, and its framing forbidden', async () => {
    const { app } = await start();

    const page = await send(app, 'GET', '/reference/');

    expect(page.statusCode).toBe(200);
    expect(page.headers['content-security-policy']).toBeUndefined();
    expect(page.headers['x-frame-options']).toBe('DENY');
  });
});

describe('cross-origin requests (security §6.2)', () => {
  it('let the admin’s origin read responses, with credentials', async () => {
    const { app } = await start();

    const response = await send(app, 'GET', '/admin/v1/ping', {
      origin: BROWSER_HEADERS.origin ?? '',
    });

    expect(response.headers).toMatchObject({
      'access-control-allow-origin': 'http://localhost:5173',
      'access-control-allow-credentials': 'true',
      vary: 'Origin',
    });
    expect(response.headers['access-control-expose-headers']).toContain('x-request-id');
    expect(response.headers['access-control-expose-headers']).toContain('ratelimit-remaining');
  });

  it('let no other origin read them', async () => {
    const { app } = await start();

    const response = await send(app, 'GET', '/admin/v1/ping', { origin: 'https://evil.example' });

    expect(response.statusCode).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers.vary).toBe('Origin');
  });

  it('answer the admin’s preflight with the methods and headers it may send', async () => {
    const { app } = await start();

    const allowed = await send(app, 'OPTIONS', '/admin/v1/stores/x/probes', {
      origin: 'http://localhost:5173',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type, idempotency-key, x-requested-with',
    });
    const refused = await send(app, 'OPTIONS', '/admin/v1/submissions', {
      origin: 'https://evil.example',
      'access-control-request-method': 'POST',
    });

    expect(allowed.statusCode).toBe(204);
    expect(allowed.headers).toMatchObject({
      'access-control-allow-origin': 'http://localhost:5173',
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
      'access-control-max-age': '600',
    });
    expect(allowed.headers['access-control-allow-headers']).toContain('idempotency-key');
    expect(allowed.headers['access-control-allow-headers']).toContain('if-match');
    expect(refused.statusCode).toBe(204);
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('request forgery (security §6.3)', () => {
  it.each([
    ['without an origin', { 'x-requested-with': 'fetch' }],
    ['from another origin', { origin: 'https://evil.example', 'x-requested-with': 'fetch' }],
    ['without the custom header', { origin: 'http://localhost:5173' }],
    ['with an empty custom header', { origin: 'http://localhost:5173', 'x-requested-with': ' ' }],
  ])('refuses a change %s, before the handler runs', async (_, headers) => {
    const { app } = await start();

    const response = await send(app, 'POST', '/admin/v1/submissions', headers, { text: 'x' });

    expect(response.statusCode).toBe(403);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(response.json()).toMatchObject({ code: 'forbidden', status: 403 });
    expect(world.handled).toBe(0);
  });

  it('accepts a change from the admin, and reads without either header', async () => {
    const { app } = await start();

    const change = await send(app, 'POST', '/admin/v1/submissions', BROWSER_HEADERS, { text: 'x' });
    const read = await send(app, 'GET', '/admin/v1/ping');

    expect(change.statusCode).toBe(201);
    expect(read.statusCode).toBe(200);
  });

  it('protects the Auth API, where sign-in has no session yet', async () => {
    const { app } = await start();

    const response = await send(
      app,
      'POST',
      '/auth/v1/login',
      {},
      { email: 'a@b.c', password: 'x' },
    );

    expect(response.statusCode).toBe(403);
  });
});

describe('rate limits (API design §8)', () => {
  it('state the bucket on every limited response, and refuse with Retry-After once it is empty', async () => {
    const { app } = await start();
    const statuses: number[] = [];
    let last: LightMyRequestResponse | undefined;

    for (let index = 0; index < 41; index += 1) {
      last = await send(app, 'GET', '/admin/v1/ping', { cookie: SESSION });
      statuses.push(last.statusCode);
    }

    expect(statuses.filter((status) => status === 200)).toHaveLength(40);
    expect(last?.statusCode).toBe(429);
    expect(last?.headers).toMatchObject({
      'ratelimit-limit': '40',
      'ratelimit-remaining': '0',
      'ratelimit-reset': '2',
      'retry-after': '1',
    });
    expect(last?.json()).toMatchObject({ code: 'rate_limited', meta: { retryAfterSeconds: 1 } });
  });

  it('count each client apart: another session still has its whole bucket', async () => {
    const { app } = await start();
    for (let index = 0; index < 41; index += 1) {
      await send(app, 'GET', '/admin/v1/ping', { cookie: SESSION });
    }

    const other = await send(app, 'GET', '/admin/v1/ping', { cookie: '__Host-sb_session=other' });

    expect(other.statusCode).toBe(200);
    expect(other.headers['ratelimit-remaining']).toBe('39');
  });

  it('leave the system routes alone', async () => {
    const { app } = await start();

    const response = await send(app, 'GET', '/healthz');

    expect(response.headers['ratelimit-limit']).toBeUndefined();
  });
});

describe('programs with an API token (P8-WP1)', () => {
  const program = { authorization: `Bearer ${API_TOKEN}` };
  const change = { ...program, 'idempotency-key': 'program-1' };

  it('change a store without the headers of a browser, which cannot send theirs', async () => {
    const { app, keys } = await start();

    const made = await send(app, 'POST', STORE_PATH, change, { text: 'x' });
    const guess = { ...change, authorization: 'Bearer sbt_guess' };
    const refused = await send(app, 'POST', STORE_PATH, guess, { text: 'x' });

    expect(made.statusCode).toBe(201);
    expect(refused.statusCode).toBe(401);
    // The keys of a program are its own.
    expect([...keys.records.keys()].join()).toContain(`api-token:${PROGRAM}`);
  });

  it('are no way around the check on a route that no token opens', async () => {
    const { app } = await start();

    const response = await send(app, 'POST', '/admin/v1/submissions', program, { text: 'x' });

    expect(response.statusCode).toBe(403);
    expect(world.handled).toBe(0);
  });

  it('are counted with every answer, the first one and refusals for the rate included', async () => {
    const { app } = await start();
    const path = STORE_PATH.replace('probes', 'old-probe');
    const statuses: number[] = [];
    // The first request draws from the address's bucket: the token is known only after it.
    for (let index = 0; index < 42; index += 1) {
      statuses.push((await send(app, 'GET', path, program)).statusCode);
    }

    expect(statuses.filter((status) => status === 200)).toHaveLength(41);
    expect(statuses.at(-1)).toBe(429);
    const counted = world.events.filter((event) => event.startsWith('program'));
    expect(counted).toHaveLength(42);
    expect(counted.at(-1)).toBe('program readOldProbe 429');
    // Nor do they spend what the address has.
    expect((await send(app, 'GET', path)).headers['ratelimit-remaining']).toBe('38');
  });
});

describe('deprecated operations (API design §9)', () => {
  it('say since when and until when on every answer, and others say nothing', async () => {
    const { app } = await start();
    const path = STORE_PATH.replace('probes', 'old-probe');

    for (const headers of [{ cookie: SESSION }, {}]) {
      expect((await send(app, 'GET', path, headers)).headers).toMatchObject({
        deprecation: `@${String(Date.UTC(2026, 11, 1) / 1_000)}`,
        sunset: 'Wed, 01 Dec 2027 00:00:00 GMT',
      });
    }
    expect((await send(app, 'GET', '/admin/v1/ping')).headers).not.toHaveProperty('deprecation');
  });
});

describe('idempotency keys (API design §6.2)', () => {
  it('replay the first response to a retry, without running the handler again', async () => {
    const { app } = await start();
    const headers = { ...CHANGE, 'idempotency-key': 'key-1' };

    const first = await send(app, 'POST', '/admin/v1/submissions', headers, { text: 'hello' });
    const retry = await send(app, 'POST', '/admin/v1/submissions', headers, { text: 'hello' });

    expect(first.statusCode).toBe(201);
    expect(retry.statusCode).toBe(201);
    expect(retry.json()).toEqual(first.json());
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(world.handled).toBe(1);
  });

  it('refuse the same key with another payload, and a malformed key', async () => {
    const { app } = await start();
    const headers = { ...CHANGE, 'idempotency-key': 'key-1' };
    await send(app, 'POST', '/admin/v1/submissions', headers, { text: 'hello' });

    const other = await send(app, 'POST', '/admin/v1/submissions', headers, { text: 'bye' });
    const malformed = await send(
      app,
      'POST',
      '/admin/v1/submissions',
      { ...CHANGE, 'idempotency-key': 'has spaces' },
      { text: 'hello' },
    );

    expect(other.statusCode).toBe(409);
    expect(other.json()).toMatchObject({ code: 'idempotency_conflict' });
    expect(malformed.statusCode).toBe(400);
    expect(world.handled).toBe(1);
  });

  it('keep each caller’s keys apart', async () => {
    const { app } = await start();
    await send(
      app,
      'POST',
      '/admin/v1/submissions',
      { ...CHANGE, 'idempotency-key': 'k' },
      { text: 'a' },
    );

    const other = await send(
      app,
      'POST',
      '/admin/v1/submissions',
      { ...BROWSER_HEADERS, cookie: '__Host-sb_session=someone-else', 'idempotency-key': 'k' },
      { text: 'b' },
    );

    expect(other.statusCode).toBe(201);
    expect(world.handled).toBe(2);
  });

  it('store a store route’s response in its unit of work, with the change', async () => {
    const { app, keys } = await start();

    const response = await send(
      app,
      'POST',
      STORE_PATH,
      { ...CHANGE, 'idempotency-key': 'probe-1' },
      { text: 'hello' },
    );

    expect(response.statusCode).toBe(201);
    expect(world.events).toEqual(['claimed', 'handled', 'stored in the unit', 'committed']);
    expect([...keys.records.values()]).toEqual([
      expect.objectContaining({ status: 'completed', responseStatus: 201 }),
    ]);
  });

  it('release the key when the change fails, so that the client may retry', async () => {
    const { app, keys } = await start();

    const response = await send(
      app,
      'POST',
      STORE_PATH,
      { ...CHANGE, 'idempotency-key': 'probe-1' },
      { text: 'fail' },
    );

    expect(response.statusCode).toBe(500);
    expect(world.events).toEqual(['claimed', 'handled', 'rolled back', 'released']);
    expect(keys.records.size).toBe(0);
  });

  it('are required where the contract says so', async () => {
    const { app } = await start();

    const response = await send(app, 'POST', STORE_PATH, CHANGE, { text: 'hello' });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'bad_request' });
    expect(world.handled).toBe(0);
  });

  it('answer a retry while the first request is still running with 409', async () => {
    const { app, keys } = await start();
    const scope = `admin:submit:-:session:${createHash('sha256').update('member-token').digest('hex')}`;
    keys.records.set(`${scope} k`, {
      requestHash: requestHashOf(submit, { params: {}, query: {}, body: { text: 'a' } }),
      status: 'in_progress',
      responseStatus: null,
      responseBody: null,
    });

    const response = await send(
      app,
      'POST',
      '/admin/v1/submissions',
      { ...CHANGE, 'idempotency-key': 'k' },
      { text: 'a' },
    );

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'conflict' });
    expect(world.handled).toBe(0);
  });
});

describe('optimistic concurrency (API design §6.2)', () => {
  it('sends the version of a versioned resource as its ETag', async () => {
    const { app } = await start();

    const response = await send(app, 'GET', '/admin/v1/notes/current');

    expect(response.headers.etag).toBe('"3"');
  });

  it('changes the resource when If-Match names its version, with the new ETag', async () => {
    const { app } = await start();

    const response = await send(
      app,
      'PUT',
      '/admin/v1/notes/current',
      { ...CHANGE, 'if-match': '"3"' },
      { text: 'second' },
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ text: 'second', version: 4 });
    expect(response.headers.etag).toBe('"4"');
  });

  it('answers a stale version with 412 and the current state, without undeclared fields', async () => {
    const { app } = await start();

    const response = await send(
      app,
      'PUT',
      '/admin/v1/notes/current',
      { ...CHANGE, 'if-match': '"2"' },
      { text: 'second' },
    );

    expect(response.statusCode).toBe(412);
    expect(response.headers.etag).toBe('"3"');
    expect(response.json()).toMatchObject({
      code: 'version_conflict',
      current: { text: 'first', version: 3 },
    });
    expect(response.body).not.toContain('internal');
    expect(world.note).toEqual({ text: 'first', version: 3 });
  });

  it('answers a change without If-Match with 428, and a foreign one with 400', async () => {
    const { app } = await start();

    const missing = await send(app, 'PUT', '/admin/v1/notes/current', CHANGE, { text: 'x' });
    const foreign = await send(
      app,
      'PUT',
      '/admin/v1/notes/current',
      { ...CHANGE, 'if-match': '*' },
      { text: 'x' },
    );

    expect(missing.statusCode).toBe(428);
    expect(missing.json()).toMatchObject({ code: 'precondition_required' });
    expect(foreign.statusCode).toBe(400);
  });
});

describe('the Storefront API (API design §4, §8, §10.3)', () => {
  const SHELF = '/storefront/v1/shelf';
  const key = { 'x-publishable-key': KNOWN_KEY };

  it('is read by pages of any origin, without credentials', async () => {
    const { app } = await start();

    const response = await send(app, 'GET', SHELF, { ...key, origin: 'https://shop.example' });
    const preflight = await send(app, 'OPTIONS', `${SHELF}?draft=true`, {
      origin: 'https://shop.example',
      'access-control-request-method': 'GET',
    });

    for (const { headers } of [response, preflight]) {
      expect(headers['access-control-allow-origin']).toBe('*');
      expect(headers['access-control-allow-credentials']).toBeUndefined();
    }
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers['access-control-allow-headers']).toContain('x-publishable-key');
    // Only the storefront server has a service token, and it is not a page.
    expect(preflight.headers['access-control-allow-headers']).not.toContain('authorization');
    expect(response.headers['access-control-expose-headers']).toContain('x-cache-tags');
  });

  it('refuses a request without a credential, readable as any other', async () => {
    const { app } = await start();

    const response = await send(app, 'GET', SHELF);

    expect(response.statusCode).toBe(401);
    expect(response.headers['access-control-allow-origin']).toBe('*');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers.etag).toBeUndefined();
  });

  it('sends what caching needs, and no body again while nothing changed', async () => {
    const { app } = await start();

    const first = await send(app, 'GET', SHELF, key);
    const etag = String(first.headers.etag);
    const again = await send(app, 'GET', SHELF, { ...key, 'if-none-match': etag });
    world.note = { text: 'second', version: 4 };
    const changed = await send(app, 'GET', SHELF, { ...key, 'if-none-match': etag });

    expect(first.json()).toEqual({ note: 'first', store: STORE });
    expect(first.headers).toMatchObject({
      'cache-control': 'private, no-cache',
      'x-cache-tags': 'store:s1,product:p1',
    });
    expect(String(first.headers.vary)).toContain('x-publishable-key');
    expect(again.statusCode).toBe(304);
    expect(again.body).toBe('');
    expect(again.headers).toMatchObject({
      etag,
      'cache-control': 'private, no-cache',
      'x-cache-tags': 'store:s1,product:p1',
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ note: 'second' });
    expect(changed.headers.etag).not.toBe(etag);
  });

  it('never lets a draft be stored', async () => {
    const { app } = await start();

    const draft = await send(app, 'GET', `${SHELF}?draft=true`, key);

    expect(draft.headers['cache-control']).toBe('private, no-store');
  });

  it('limits a headless store and address, and made-up keys together; not the storefront', async () => {
    const { app } = await start();
    const spend = async (headers: () => Record<string, string>) => {
      let refused = 0;
      for (let n = 0; n < 101; n += 1) {
        const { statusCode } = await app.inject({ method: 'GET', url: SHELF, headers: headers() });
        if (statusCode === 429) refused += 1;
      }
      return refused;
    };
    let made = 0;

    expect(await spend(() => key)).toBe(1);
    expect(await spend(() => ({ 'x-publishable-key': `pk_made_up_${String((made += 1))}` }))).toBe(
      1,
    );
    expect(await spend(() => ({ authorization: 'Bearer valid' }))).toBe(0);
    const refused = await send(app, 'GET', SHELF, key);
    expect(refused.statusCode).toBe(429);
  });
});
