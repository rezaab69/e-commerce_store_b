// P1-WP6 against PostgreSQL and Valkey in containers: the Valkey token bucket, idempotency keys of
// an account route and of a store route (replay, conflict, a concurrent retry, release after a
// failure, abandoned and expired claims), cursor pagination, and request forgery over real HTTP.
import { randomUUID } from 'node:crypto';

import { manualClock, systemClock, type Uuid } from '@sb/core';
import { createDatabase, type RuntimeDatabase } from '@sb/db';
import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { liftStaffLimit } from '../../../test/staff-limit.ts';
import { PostgresIdempotencyStore } from '../database/idempotency-store.ts';
import { IDEMPOTENCY_LEASE_MS, IDEMPOTENCY_TTL_MS } from './idempotency.ts';
import { InProcessRateLimiter, ValkeyRateLimiter } from './rate-limit.ts';

const services = inject('testServices');
// sb_system reads every store's rows: the tests count them from outside the stores.
const system = new pg.Pool({ connectionString: services.database.system });
let harness: Harness;
let merchant: Merchant;
let valkey: Redis;

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('keys');
  await liftStaffLimit(harness.api, harness.env.SYSTEM_DATABASE_URL ?? '', merchant.storeUuid);
  valkey = new Redis(services.valkeyUrl);
});

afterAll(async () => {
  await harness.close();
  await system.end();
  valkey.disconnect();
});

async function roleId(key: string): Promise<string> {
  const roles = await harness.call('GET', `/admin/v1/stores/${merchant.storeId}/roles`, {
    cookie: merchant.cookie,
  });
  const role = (roles.body.data as { id: string; key: string }[]).find((r) => r.key === key);
  return role?.id ?? '';
}

async function invitationsTo(email: string): Promise<number> {
  const { rows } = await system.query<{ count: string }>(
    'select count(*) from platform.invitations where email = $1',
    [email],
  );
  return Number(rows[0]?.count ?? 0);
}

describe('the Valkey token bucket (API design §8)', () => {
  it('refuses once the burst is spent and refills at the rate, shared through Valkey', async () => {
    const clock = manualClock('2026-12-08T10:00:00.000Z');
    const failures: unknown[] = [];
    const limiter = new ValkeyRateLimiter(valkey, clock, new InProcessRateLimiter(clock), (error) =>
      failures.push(error),
    );
    // A second process, with its own limiter, draws from the same bucket.
    const other = new ValkeyRateLimiter(valkey, clock, new InProcessRateLimiter(clock));
    const key = `ratelimit:test:${randomUUID()}`;
    const rule = { ratePerSecond: 2, burst: 3 };

    const verdicts = [
      await limiter.take(key, rule),
      await other.take(key, rule),
      await limiter.take(key, rule),
      await other.take(key, rule),
    ];
    clock.advance(500);
    const refilled = await limiter.take(key, rule);
    const ttl = await valkey.pttl(key);

    expect(verdicts.map(({ allowed, remaining }) => [allowed, remaining])).toEqual([
      [true, 2],
      [true, 1],
      [true, 0],
      [false, 0],
    ]);
    expect(verdicts[3]).toMatchObject({ resetSeconds: 2, retryAfterSeconds: 1 });
    expect(refilled).toMatchObject({ allowed: true, remaining: 0 });
    // The state lives until the bucket would be full again, then disappears.
    expect(ttl).toBeGreaterThan(1_000);
    expect(ttl).toBeLessThanOrEqual(2_500);
    expect(failures).toEqual([]);
  });

  it('states the bucket on the API’s responses', async () => {
    const reply = await harness.call('GET', '/admin/v1/me', { cookie: merchant.cookie });

    // The bucket refills at 20 a second, so only bounds are certain between two calls.
    expect(reply.headers.get('ratelimit-limit')).toBe('40');
    expect(Number(reply.headers.get('ratelimit-remaining'))).toBeLessThanOrEqual(39);
    expect(Number(reply.headers.get('ratelimit-reset'))).toBeGreaterThanOrEqual(1);
  });
});

describe('idempotency keys (API design §6.2)', () => {
  it('create a store once, and replay its response to a retry (an account route)', async () => {
    const handle = `again-${randomUUID().slice(0, 8)}`;
    const body = {
      name: 'Again',
      handle,
      countryCode: 'DE',
      currencyCode: 'EUR',
      timezone: 'Europe/Berlin',
      defaultLocale: 'de',
    };
    const options = { cookie: merchant.cookie, body, headers: { 'idempotency-key': randomUUID() } };
    const path = `/admin/v1/organizations/${merchant.organizationId}/stores`;

    const first = await harness.call('POST', path, options);
    const retry = await harness.call('POST', path, options);

    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(retry.body).toEqual(first.body);
    expect(retry.headers.get('idempotent-replayed')).toBe('true');
    const { rows } = await system.query('select id from platform.stores where handle = $1', [
      handle,
    ]);
    expect(rows).toHaveLength(1);
  });

  it('invite once for a key, refuse it with another payload (a store route)', async () => {
    const email = `keyed-${randomUUID().slice(0, 8)}@example.com`;
    const key = randomUUID();
    const path = `/admin/v1/stores/${merchant.storeId}/invitations`;
    const body = { email, roleId: await roleId('admin') };
    const headers = { 'idempotency-key': key };

    const first = await harness.call('POST', path, { cookie: merchant.cookie, body, headers });
    const retry = await harness.call('POST', path, { cookie: merchant.cookie, body, headers });
    const other = await harness.call('POST', path, {
      cookie: merchant.cookie,
      body: { ...body, email: `other-${email}` },
      headers,
    });

    expect(first.status).toBe(201);
    expect(retry.body).toEqual(first.body);
    expect(other.status).toBe(409);
    expect(other.body).toMatchObject({ code: 'idempotency_conflict' });
    expect(await invitationsTo(email)).toBe(1);
    expect(await invitationsTo(`other-${email}`)).toBe(0);
  });

  it('let a concurrent retry neither invite twice nor fail the first', async () => {
    const email = `racing-${randomUUID().slice(0, 8)}@example.com`;
    const options = {
      cookie: merchant.cookie,
      body: { email, roleId: await roleId('admin') },
      headers: { 'idempotency-key': randomUUID() },
    };
    const path = `/admin/v1/stores/${merchant.storeId}/invitations`;

    const replies = await Promise.all([
      harness.call('POST', path, options),
      harness.call('POST', path, options),
      harness.call('POST', path, options),
    ]);

    // Each is the invitation, created or replayed, or 409 while the first was still running.
    for (const reply of replies) expect([201, 409]).toContain(reply.status);
    expect(replies.filter((reply) => reply.status === 201).length).toBeGreaterThanOrEqual(1);
    expect(await invitationsTo(email)).toBe(1);
  });

  it('release the key of a change that failed, so that a corrected request may use it', async () => {
    const email = `fixed-${randomUUID().slice(0, 8)}@example.com`;
    const path = `/admin/v1/stores/${merchant.storeId}/invitations`;
    const headers = { 'idempotency-key': randomUUID() };
    // A role identifier of no role of the store: the use case refuses it.
    const unknownRole = (await roleId('admin')).replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'));

    const failed = await harness.call('POST', path, {
      cookie: merchant.cookie,
      body: { email, roleId: unknownRole },
      headers,
    });
    const corrected = await harness.call('POST', path, {
      cookie: merchant.cookie,
      body: { email, roleId: await roleId('admin') },
      headers,
    });

    expect(failed.status).toBeGreaterThanOrEqual(400);
    expect(corrected.status).toBe(201);
    expect(await invitationsTo(email)).toBe(1);
  });
});

describe('the idempotency store', () => {
  let db: RuntimeDatabase;
  let close: () => Promise<void>;
  let store: PostgresIdempotencyStore;

  beforeAll(() => {
    const connection = createDatabase({
      url: services.database.runtime,
      applicationName: 'sb-test',
      onIdleError: () => undefined,
    });
    db = connection.db;
    close = () => connection.close();
    store = new PostgresIdempotencyStore(db, { controlTransaction: () => undefined });
  });

  afterAll(async () => {
    await close();
  });

  const scope = (): string => `test:${randomUUID()}`;

  it('claims a key once; a second claim reads the first', async () => {
    const s = scope();
    const now = systemClock.now();

    const first = await store.claim({ scope: s, key: 'k', requestHash: 'h', now });
    const second = await store.claim({ scope: s, key: 'k', requestHash: 'h', now });
    await store.complete(s, 'k', { status: 201, body: { id: 'x' } }, now);
    const third = await store.claim({ scope: s, key: 'k', requestHash: 'h', now });

    expect(first).toEqual({ record: null });
    expect(second.record).toMatchObject({ status: 'in_progress', requestHash: 'h' });
    expect(third.record).toEqual({
      status: 'completed',
      requestHash: 'h',
      responseStatus: 201,
      responseBody: { id: 'x' },
    });
  });

  it('takes over a claim abandoned past its lease, and a record past its 24 hours', async () => {
    const abandoned = scope();
    const expired = scope();
    const start = new Date('2026-12-08T10:00:00.000Z');
    await store.claim({ scope: abandoned, key: 'k', requestHash: 'h1', now: start });
    await store.claim({ scope: expired, key: 'k', requestHash: 'h1', now: start });
    await store.complete(expired, 'k', { status: 201, body: null }, start);

    const withinLease = await store.claim({
      scope: abandoned,
      key: 'k',
      requestHash: 'h2',
      now: new Date(start.getTime() + IDEMPOTENCY_LEASE_MS - 1),
    });
    const afterLease = await store.claim({
      scope: abandoned,
      key: 'k',
      requestHash: 'h2',
      now: new Date(start.getTime() + IDEMPOTENCY_LEASE_MS),
    });
    const afterExpiry = await store.claim({
      scope: expired,
      key: 'k',
      requestHash: 'h2',
      now: new Date(start.getTime() + IDEMPOTENCY_TTL_MS),
    });

    expect(withinLease.record).toMatchObject({ status: 'in_progress', requestHash: 'h1' });
    expect(afterLease).toEqual({ record: null });
    expect(afterExpiry).toEqual({ record: null });
  });

  it('releases a claim, and deletes what has expired', async () => {
    const released = scope();
    const old = scope();
    const now = new Date('2026-12-08T10:00:00.000Z');
    await store.claim({ scope: released, key: 'k', requestHash: 'h', now });
    await store.release(released, 'k');
    await store.claim({ scope: old, key: 'k', requestHash: 'h', now: new Date('2020-01-01') });

    expect(await store.claim({ scope: released, key: 'k', requestHash: 'h', now })).toEqual({
      record: null,
    });
    expect(await store.deleteExpired(now)).toBeGreaterThanOrEqual(1);
    const { rows } = await system.query(
      'select 1 from platform.idempotency_keys where scope = $1',
      [old],
    );
    expect(rows).toEqual([]);
  });
});

describe('cursor pagination (API design §6.1)', () => {
  it('pages through the open invitations, newest first, each once', async () => {
    const shop = await harness.merchantWithStore('pages');
    await liftStaffLimit(harness.api, harness.env.SYSTEM_DATABASE_URL ?? '', shop.storeUuid);
    const admin = await harness.call('GET', `/admin/v1/stores/${shop.storeId}/roles`, {
      cookie: shop.cookie,
    });
    const role = (admin.body.data as { id: string; key: string }[]).find((r) => r.key === 'admin');
    const invited: string[] = [];
    for (const name of ['ann', 'ben', 'cyd']) {
      const created = await harness.call('POST', `/admin/v1/stores/${shop.storeId}/invitations`, {
        cookie: shop.cookie,
        body: { email: `${name}-${randomUUID().slice(0, 6)}@example.com`, roleId: role?.id },
      });
      invited.push(String(created.body.id));
    }
    const path = `/admin/v1/stores/${shop.storeId}/invitations`;

    const first = await harness.call('GET', `${path}?limit=2`, { cookie: shop.cookie });
    const page = first.body.page as { nextCursor: string; hasMore: boolean };
    const second = await harness.call(
      'GET',
      `${path}?limit=2&cursor=${encodeURIComponent(page.nextCursor)}`,
      { cookie: shop.cookie },
    );
    const forged = await harness.call('GET', `${path}?cursor=bm90LWEtY3Vyc29y`, {
      cookie: shop.cookie,
    });

    const ids = (reply: typeof first): string[] =>
      (reply.body.data as { id: string }[]).map(({ id }) => id);
    expect(page.hasMore).toBe(true);
    expect([...ids(first), ...ids(second)]).toEqual(invited.toReversed());
    expect(second.body.page).toEqual({ nextCursor: null, hasMore: false });
    expect(forged.status).toBe(422);
    expect(forged.body).toMatchObject({ errors: [{ path: 'cursor', code: 'invalid_cursor' }] });
  });
});

describe('request forgery over HTTP (security §6.3)', () => {
  it('refuses a change without the admin’s origin and header, and lets the admin read', async () => {
    const forged = await fetch(`${harness.url}/admin/v1/organizations/${merchant.organizationId}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: merchant.cookie,
        origin: 'https://evil.example',
      },
      body: JSON.stringify({ name: 'Taken over' }),
    });
    const read = await fetch(`${harness.url}/admin/v1/me`, {
      headers: { cookie: merchant.cookie, origin: harness.env.ADMIN_URL },
    });

    expect(forged.status).toBe(403);
    expect(read.status).toBe(200);
    expect(read.headers.get('access-control-allow-origin')).toBe(harness.env.ADMIN_URL);
    expect(read.headers.get('access-control-allow-credentials')).toBe('true');
    const { rows } = await system.query<{ name: string }>(
      'select name from platform.organizations where id = $1',
      [await organizationUuid()],
    );
    expect(rows[0]?.name).not.toBe('Taken over');
  });
});

async function organizationUuid(): Promise<Uuid> {
  const { rows } = await system.query<{ id: Uuid }>(
    `select o.id from platform.organizations o join platform.stores s on s.organization_id = o.id
      where s.id = $1`,
    [merchant.storeUuid],
  );
  return rows[0]?.id ?? ('' as Uuid);
}
