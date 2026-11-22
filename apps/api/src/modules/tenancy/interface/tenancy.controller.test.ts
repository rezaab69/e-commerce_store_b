// The tenancy routes of the Admin API over the in-memory test bed: statuses and the mapping of
// use-case results to contract bodies. The same flows against PostgreSQL are in
// tenancy.int.test.ts.
import { Writable } from 'node:stream';

import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { TENANCY_ROUTES } from '@sb/contracts';
import { appError, createUuidV7Generator, err, ok, type Uuid } from '@sb/core';
import { afterEach, describe, expect, it } from 'vitest';

import { loadApiEnv } from '../../../env.ts';
import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import { EndpointInterceptor } from '../../../runtime/http/endpoint.ts';
import {
  createFastifyAdapter,
  initHttpApp,
  NEST_HTTP_OPTIONS,
} from '../../../runtime/http/http-app.ts';
import { ProblemFilter } from '../../../runtime/http/problem-filter.ts';
import { createLogger } from '../../../runtime/logging/logger.ts';
import { RuntimeModule } from '../../../runtime/runtime.module.ts';
import { STORE_ACCESS } from '../../../runtime/tokens.ts';
import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { AccountCreationHooks, SessionAuthenticator } from '../../identity/index.ts';
import { createTenancyUseCases } from '../application/use-cases.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';
import { tenancyTestbed } from '../test-support/testbed.ts';
import { AccountOrganizationHook } from './account-organization.hook.ts';
import { TenancyStoreAccess } from './store-access.ts';
import { TenancyController } from './tenancy.controller.ts';

const env = loadApiEnv({ overrides: { APP_ENV: 'test' } });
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

const ada = '0190f8a4-3b2c-7d6e-8f00-00000000000a' as Uuid;
const eve = '0190f8a4-3b2c-7d6e-8f00-00000000000e' as Uuid;

/** Signs requests in as Ada or Eve by their cookie; anything else is not signed in. */
const sessions = {
  authenticate: (cookie: string | undefined) => {
    const userId = cookie === 'ada' ? ada : cookie === 'eve' ? eve : undefined;
    return Promise.resolve(
      userId === undefined
        ? err(appError('unauthenticated', 'Sign in to continue.'))
        : ok({ userId, sessionId: userId, email: 'x@example.com', name: 'X' }),
    );
  },
};

const running: NestFastifyApplication[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()));
});

async function start(): Promise<{ app: NestFastifyApplication; organizationId: string }> {
  const bed = tenancyTestbed();
  const hooks = new AccountCreationHooks();
  const moduleRef = await Test.createTestingModule({
    imports: [RuntimeModule.forRoot(env, logger)],
    controllers: [TenancyController],
    providers: [
      { provide: TENANCY_USE_CASES, useValue: createTenancyUseCases(bed.deps) },
      { provide: SessionAuthenticator, useValue: sessions },
      { provide: AccountCreationHooks, useValue: hooks },
      AccountOrganizationHook,
      { provide: STORE_ACCESS, useClass: TenancyStoreAccess },
      // The unit of work's transaction is PostgreSQL's; the in-memory store needs none.
      { provide: UnitOfWork, useValue: { run: (_store: unknown, fn: () => unknown) => fn() } },
      { provide: APP_FILTER, useClass: ProblemFilter },
      { provide: APP_INTERCEPTOR, useClass: EndpointInterceptor },
    ],
  }).compile();
  const ids = createUuidV7Generator();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(ids), {
    ...NEST_HTTP_OPTIONS,
    logger: false,
  });
  await initHttpApp(app, { env, logger, ids, contracts: TENANCY_ROUTES });
  running.push(app);
  // Sign-up's hook, registered by AccountOrganizationHook when the module started.
  await hooks.run({} as ControlTransaction, {
    userId: ada,
    email: 'ada@example.com',
    name: 'Ada',
    now: bed.clock.now(),
  });
  const organizations = await call(app, 'GET', '/admin/v1/organizations', 'ada');
  const [organization] = (organizations.body as { data: { id: string }[] }).data;
  return { app, organizationId: organization?.id ?? '' };
}

async function call(
  app: NestFastifyApplication,
  method: 'GET' | 'POST' | 'PATCH',
  url: string,
  cookie?: string,
  body?: object,
): Promise<{ status: number; body: unknown }> {
  const response = await app.inject({
    method,
    url,
    headers: cookie === undefined ? {} : { cookie },
    ...(body === undefined ? {} : { payload: body }),
  });
  return { status: response.statusCode, body: JSON.parse(response.body) as unknown };
}

const storeInput = {
  name: 'Northwind Lamps',
  handle: 'northwind',
  countryCode: 'DE',
  currencyCode: 'EUR',
  timezone: 'Europe/Berlin',
  defaultLocale: 'de',
};

describe('organizations and stores over HTTP', () => {
  it('lists, reads and updates the organization created at sign-up', async () => {
    const { app, organizationId } = await start();

    const read = await call(app, 'GET', `/admin/v1/organizations/${organizationId}`, 'ada');
    const updated = await call(app, 'PATCH', `/admin/v1/organizations/${organizationId}`, 'ada', {
      countryCode: 'GB',
    });

    expect(organizationId).toMatch(/^org_/);
    expect(read).toMatchObject({
      status: 200,
      body: { name: 'Ada', role: 'owner', billingEmail: 'ada@example.com' },
    });
    expect(updated).toMatchObject({ status: 200, body: { countryCode: 'GB' } });
  });

  it('creates, lists, reads and updates a store', async () => {
    const { app, organizationId } = await start();

    const created = await call(
      app,
      'POST',
      `/admin/v1/organizations/${organizationId}/stores`,
      'ada',
      storeInput,
    );
    const storeId = (created.body as { id: string }).id;
    const listed = await call(app, 'GET', '/admin/v1/stores', 'ada');
    const read = await call(app, 'GET', `/admin/v1/stores/${storeId}`, 'ada');
    const updated = await call(app, 'PATCH', `/admin/v1/stores/${storeId}`, 'ada', {
      name: 'Northwind',
    });

    expect(created).toMatchObject({
      status: 201,
      body: {
        id: expect.stringMatching(/^store_/) as unknown,
        organizationId,
        status: 'trial',
        primaryDomain: 'northwind.stores.test',
        createdAt: '2026-11-22T10:00:00.000Z',
        launchedAt: null,
      },
    });
    expect(listed).toMatchObject({ status: 200, body: { data: [{ id: storeId }] } });
    expect(read).toMatchObject({ status: 200, body: { id: storeId } });
    expect(updated).toMatchObject({ status: 200, body: { name: 'Northwind' } });
  });

  it('answers 401 without a session, and 404 to a stranger or for a malformed id', async () => {
    const { app, organizationId } = await start();

    const anonymous = await call(app, 'GET', '/admin/v1/organizations');
    const stranger = await call(app, 'GET', `/admin/v1/organizations/${organizationId}`, 'eve');
    const malformed = await call(app, 'GET', '/admin/v1/stores/store_nonsense', 'ada');
    const unknown = await call(
      app,
      'GET',
      '/admin/v1/stores/store_01h455vb4pex5vsknk084sn02q',
      'ada',
    );

    expect(anonymous).toMatchObject({ status: 401, body: { code: 'unauthenticated' } });
    expect([stranger.status, malformed.status, unknown.status]).toEqual([404, 404, 404]);
  });

  it('answers a taken handle with 409 and an invalid one with 422', async () => {
    const { app, organizationId } = await start();
    const path = `/admin/v1/organizations/${organizationId}/stores`;
    await call(app, 'POST', path, 'ada', storeInput);

    const taken = await call(app, 'POST', path, 'ada', storeInput);
    const reserved = await call(app, 'POST', path, 'ada', { ...storeInput, handle: 'admin' });

    expect(taken).toMatchObject({ status: 409, body: { meta: { field: 'handle' } } });
    expect(reserved).toMatchObject({
      status: 422,
      body: { errors: [{ path: 'handle', code: 'reserved' }] },
    });
  });
});
