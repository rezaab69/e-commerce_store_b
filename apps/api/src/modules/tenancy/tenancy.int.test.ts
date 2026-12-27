// Organizations and stores end to end (P1-WP2 Verify): HTTP into the API with PostgreSQL and
// Valkey in containers. Creation, handle collisions, reserved handles, provisioning idempotency
// and every lifecycle transition. Tenant rows are read as the system role, past row-level
// security, to see what provisioning wrote.
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';

import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createUuidV7Generator, decodeTypeId, type Uuid } from '@sb/core';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { AppModule } from '../../app.module.ts';
import { loadApiEnv } from '../../env.ts';
import { createHttpApp } from '../../runtime/http/http-app.ts';
import { createLogger } from '../../runtime/logging/logger.ts';
import type { TenancyUseCases } from './application/use-cases.ts';
import type { StoreStatus } from './domain/lifecycle.ts';
import { TENANCY_USE_CASES } from './tenancy.tokens.ts';
import { apiFetch } from '../../../test/contract-check.ts';

const { database, valkeyUrl } = inject('testServices');
const env = loadApiEnv({
  overrides: { APP_ENV: 'test', DATABASE_URL: database.runtime, VALKEY_URL: valkeyUrl },
});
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

let api: NestFastifyApplication;
let url: string;
let system: Pool;
let valkey: Redis;
let useCases: TenancyUseCases;

beforeAll(async () => {
  api = await createHttpApp(AppModule.forRoot(env, logger), {
    env,
    logger,
    ids: createUuidV7Generator(),
  });
  await api.listen({ host: '127.0.0.1', port: 0 });
  url = (await api.getUrl()).replace('[::1]', '127.0.0.1');
  useCases = api.get<TenancyUseCases>(TENANCY_USE_CASES);
  system = new Pool({ connectionString: database.system });
  valkey = new Redis(valkeyUrl);
});

afterAll(async () => {
  await api.close();
  await system.end();
  valkey.disconnect();
});

beforeEach(async () => {
  // Every request comes from 127.0.0.1: each test starts with fresh attempt counters.
  const keys = await valkey.keys('ratelimit:auth:*');
  if (keys.length > 0) await valkey.del(...keys);
});

async function call(
  method: string,
  path: string,
  options: { body?: unknown; cookie?: string; ifMatch?: string } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await apiFetch(`${url}${path}`, {
    method,
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      ...(options.ifMatch === undefined ? {} : { 'if-match': options.ifMatch }),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>),
  };
}

/** Signs a new merchant up and in; returns the session cookie and the organization's id. */
async function merchant(): Promise<{ cookie: string; organizationId: string }> {
  const email = `owner-${randomUUID()}@example.com`;
  const password = 'correct horse battery';
  await call('POST', '/auth/v1/signup', { body: { email, password, name: 'Ada' } });
  const response = await apiFetch(`${url}/auth/v1/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  const organizations = await call('GET', '/admin/v1/organizations', { cookie });
  const [organization] = organizations.body.data as { id: string }[];
  return { cookie, organizationId: organization?.id ?? '' };
}

function storeInput(handle = `shop-${randomUUID().slice(0, 8)}`): Record<string, string> {
  return {
    name: 'Northwind Lamps',
    handle,
    countryCode: 'DE',
    currencyCode: 'EUR',
    timezone: 'Europe/Berlin',
    defaultLocale: 'de',
  };
}

function uuidOf(storeId: string): Uuid {
  const decoded = decodeTypeId('store', storeId);
  if (!decoded.ok) throw new Error(`not a store id: ${storeId}`);
  return decoded.value;
}

async function count(sql: string, storeId: Uuid): Promise<number> {
  const { rows } = await system.query<{ count: string }>(sql, [storeId]);
  return Number(rows[0]?.count ?? 0);
}

const SETTINGS = 'select count(*) from tenant.store_settings where store_id = $1';
const COUNTERS = 'select count(*) from tenant.store_counters where store_id = $1';
const CREATED_EVENTS =
  "select count(*) from platform.outbox_events where aggregate_id = $1 and type = 'store.created'";
const STATUS_EVENTS =
  'select count(*) from platform.outbox_events ' +
  "where aggregate_id = $1 and type = 'store.status_changed'";

describe('organizations and stores with their services', () => {
  it('creates the organization with the account, owned by it (P1.2.2)', async () => {
    const { cookie, organizationId } = await merchant();

    const organization = await call('GET', `/admin/v1/organizations/${organizationId}`, {
      cookie,
    });

    expect(organization).toMatchObject({
      status: 200,
      body: { name: 'Ada', role: 'owner', status: 'active', countryCode: null },
    });
  });

  it('creates a provisioned trial store with its free address, and announces it', async () => {
    const { cookie, organizationId } = await merchant();
    const input = storeInput();

    const created = await call('POST', `/admin/v1/organizations/${organizationId}/stores`, {
      cookie,
      body: input,
    });

    expect(created).toMatchObject({
      status: 201,
      body: {
        handle: input.handle,
        status: 'trial',
        primaryDomain: `${input.handle ?? ''}.stores.localhost`,
        launchedAt: null,
      },
    });
    const storeId = uuidOf(created.body.id as string);
    await expect(count(SETTINGS, storeId)).resolves.toBe(1);
    await expect(count(COUNTERS, storeId)).resolves.toBe(2);
    await expect(count(CREATED_EVENTS, storeId)).resolves.toBe(1);
    const listed = await call('GET', '/admin/v1/stores', { cookie });
    expect(listed.body.data).toEqual([created.body]);
  });

  it('keeps each store’s rows to itself: the runtime role sees none without the store', async () => {
    const { cookie, organizationId } = await merchant();
    const created = await call('POST', `/admin/v1/organizations/${organizationId}/stores`, {
      cookie,
      body: storeInput(),
    });
    const runtime = new Pool({ connectionString: database.runtime });

    try {
      const { rows } = await runtime.query(SETTINGS, [uuidOf(created.body.id as string)]);
      expect(rows).toEqual([{ count: '0' }]);
    } finally {
      await runtime.end();
    }
  });

  it('refuses a handle another store has, in any case and at the same moment', async () => {
    const { cookie, organizationId } = await merchant();
    const handle = `taken-${randomUUID().slice(0, 8)}`;
    const path = `/admin/v1/organizations/${organizationId}/stores`;

    const [first, second] = await Promise.all([
      call('POST', path, { cookie, body: storeInput(handle) }),
      call('POST', path, { cookie, body: storeInput(handle) }),
    ]);
    const upper = await call('POST', path, { cookie, body: storeInput(handle.toUpperCase()) });

    expect([first.status, second.status].sort()).toEqual([201, 409]);
    expect(upper).toMatchObject({
      status: 409,
      body: { code: 'conflict', meta: { field: 'handle' } },
    });
  });

  it('refuses reserved and malformed handles, with every invalid field', async () => {
    const { cookie, organizationId } = await merchant();
    const path = `/admin/v1/organizations/${organizationId}/stores`;

    const reserved = await call('POST', path, { cookie, body: storeInput('admin') });
    const malformed = await call('POST', path, {
      cookie,
      body: { ...storeInput('lamp--shop'), timezone: 'Mars/Olympus' },
    });

    expect(reserved).toMatchObject({
      status: 422,
      body: { errors: [{ path: 'handle', code: 'reserved' }] },
    });
    expect(malformed).toMatchObject({
      status: 422,
      body: {
        errors: [
          { path: 'handle', code: 'invalid_format' },
          { path: 'timezone', code: 'unknown_time_zone' },
        ],
      },
    });
  });

  it('hides other merchants’ organizations and stores behind 404', async () => {
    const owner = await merchant();
    const stranger = await merchant();
    const created = await call('POST', `/admin/v1/organizations/${owner.organizationId}/stores`, {
      cookie: owner.cookie,
      body: storeInput(),
    });

    const store = await call('GET', `/admin/v1/stores/${created.body.id as string}`, {
      cookie: stranger.cookie,
    });
    const organization = await call('GET', `/admin/v1/organizations/${owner.organizationId}`, {
      cookie: stranger.cookie,
    });
    const anonymous = await call('GET', '/admin/v1/stores');

    expect([store.status, organization.status, anonymous.status]).toEqual([404, 404, 401]);
  });

  it('runs provisioning again without duplicating anything (P1.2.4)', async () => {
    const { cookie, organizationId } = await merchant();
    const created = await call('POST', `/admin/v1/organizations/${organizationId}/stores`, {
      cookie,
      body: storeInput(),
    });
    const storeId = uuidOf(created.body.id as string);

    await useCases.provisionStore.execute(storeId);
    await useCases.provisionStore.execute(storeId);

    await expect(count(SETTINGS, storeId)).resolves.toBe(1);
    await expect(count(COUNTERS, storeId)).resolves.toBe(2);
    await expect(count(CREATED_EVENTS, storeId)).resolves.toBe(1);
  });

  it('takes every lifecycle transition, and refuses the rest (P1.2.5)', async () => {
    const { cookie, organizationId } = await merchant();
    // All fourteen allowed transitions, walked in five stores that each start in `trial`.
    const walks: StoreStatus[][] = [
      ['active', 'past_due', 'active', 'suspended', 'active', 'closed', 'active'],
      ['past_due', 'suspended', 'closed'],
      ['suspended'],
      ['closed', 'suspended', 'closed'],
      ['past_due', 'closed'],
    ];
    const taken = new Set<string>();
    for (const walk of walks) {
      const created = await call('POST', `/admin/v1/organizations/${organizationId}/stores`, {
        cookie,
        body: storeInput(),
      });
      const storeId = uuidOf(created.body.id as string);
      let from: StoreStatus = 'trial';
      for (const status of walk) {
        const changed = await useCases.changeStoreStatus.execute(storeId, status);
        expect(changed, `${from} → ${status}`).toMatchObject({ ok: true, value: { status } });
        taken.add(`${from}→${status}`);
        from = status;
      }
      const { rows } = await system.query<{ status: string; closed: boolean }>(
        'select status, closed_at is not null as closed from platform.stores where id = $1',
        [storeId],
      );
      expect(rows[0]).toEqual({ status: walk.at(-1), closed: walk.at(-1) === 'closed' });
      await expect(count(STATUS_EVENTS, storeId)).resolves.toBe(walk.length);
    }
    expect(taken.size).toBe(14);

    const created = await call('POST', `/admin/v1/organizations/${organizationId}/stores`, {
      cookie,
      body: storeInput(),
    });
    const storeId = uuidOf(created.body.id as string);
    await useCases.changeStoreStatus.execute(storeId, 'suspended');
    await expect(useCases.changeStoreStatus.execute(storeId, 'past_due')).resolves.toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    await expect(count(STATUS_EVENTS, storeId)).resolves.toBe(1);
  });

  it('updates the organization and the store for owners', async () => {
    const { cookie, organizationId } = await merchant();
    const created = await call('POST', `/admin/v1/organizations/${organizationId}/stores`, {
      cookie,
      body: storeInput(),
    });

    const organization = await call('PATCH', `/admin/v1/organizations/${organizationId}`, {
      cookie,
      body: { name: 'Analytical Engines', countryCode: 'GB' },
    });
    const store = await call('PATCH', `/admin/v1/stores/${created.body.id as string}`, {
      cookie,
      body: { name: 'Northwind', timezone: 'Europe/Vienna' },
    });

    expect(organization).toMatchObject({
      status: 200,
      body: { name: 'Analytical Engines', countryCode: 'GB' },
    });
    expect(store).toMatchObject({
      status: 200,
      body: { name: 'Northwind', timezone: 'Europe/Vienna', currencyCode: 'EUR' },
    });
  });

  it('keeps the general settings in the settings row, versioned with the store’s name (TEN-005)', async () => {
    const { cookie, organizationId } = await merchant();
    const created = await call('POST', `/admin/v1/organizations/${organizationId}/stores`, {
      cookie,
      body: { ...storeInput(), countryCode: 'US', currencyCode: 'USD' },
    });
    const storeId = created.body.id as string;
    const path = `/admin/v1/stores/${storeId}/settings/general`;

    const initial = await call('GET', path, { cookie });
    const updated = await call('PATCH', path, {
      cookie,
      ifMatch: '"1"',
      body: {
        name: 'Northwind US',
        contactEmail: 'hello@northwind.example',
        legalName: 'Northwind Inc.',
        address: {
          line1: '1 Main St',
          line2: '',
          city: 'Springfield',
          region: 'IL',
          postalCode: '62701',
        },
        unitSystem: 'metric',
        weightUnit: 'g',
        orderNumberPrefix: 'NW-',
        orderNumberSuffix: '-US',
      },
    });
    const stale = await call('PATCH', path, { cookie, ifMatch: '"1"', body: { legalName: 'x' } });
    // A change of the name through the store raises the settings' version too.
    await call('PATCH', `/admin/v1/stores/${storeId}`, { cookie, body: { name: 'Northwind' } });
    const latest = await call('GET', path, { cookie });
    const { rows } = await system.query<{ general: unknown; weight_unit: string }>(
      'select general, weight_unit from tenant.store_settings where store_id = $1',
      [uuidOf(storeId)],
    );

    expect(initial).toMatchObject({
      status: 200,
      body: { name: 'Northwind Lamps', unitSystem: 'imperial', weightUnit: 'lb', version: 1 },
    });
    expect(updated).toMatchObject({
      status: 200,
      body: { name: 'Northwind US', weightUnit: 'g', orderNumberPrefix: 'NW-', version: 2 },
    });
    expect(stale).toMatchObject({
      status: 412,
      body: { code: 'version_conflict', current: { legalName: 'Northwind Inc.', version: 2 } },
    });
    expect(latest).toMatchObject({ status: 200, body: { name: 'Northwind', version: 3 } });
    expect(rows).toEqual([
      {
        weight_unit: 'g',
        general: {
          contactEmail: 'hello@northwind.example',
          legalName: 'Northwind Inc.',
          address: {
            line1: '1 Main St',
            line2: '',
            city: 'Springfield',
            region: 'IL',
            postalCode: '62701',
          },
          unitSystem: 'metric',
        },
      },
    ]);
  });
});
