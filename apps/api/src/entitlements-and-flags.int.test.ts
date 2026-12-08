// Entitlements and feature flags end to end (P1-WP7): the API and the worker with PostgreSQL and
// Valkey in containers. Every store trials on a seeded plan, `GET /me` shows what it allows, the
// organization's store limit is enforced, and an override applies once invalidated. A flag is
// changed by `pnpm flags` in a process of its own, as an operator would; the running API follows
// without a restart, through the invalidation it publishes on Valkey (Verify of P1-WP7).
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';

import { Entitlements } from '@sb/contracts';
import { decodeTypeId, type Uuid } from '@sb/core';
import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, type Person, startHarness } from '../test/api-harness.ts';
import { EntitlementsService } from './modules/billing/index.ts';
import { STAFF_TOPIC } from './modules/platform/index.ts';
import { INVALIDATION_CHANNEL, invalidationMessage } from './runtime/cache/cache-invalidation.ts';

const run = promisify(execFile);
const services = inject('testServices');
const FLAGS_SCRIPT = fileURLToPath(new URL('../scripts/flags.ts', import.meta.url));

let harness: Harness;
// sb_system writes what platform staff would: overrides and staff rows, past the runtime grants.
const system = new pg.Pool({ connectionString: services.database.system });
const valkey = new Redis(services.valkeyUrl);

beforeAll(async () => {
  harness = await startHarness();
});

afterAll(async () => {
  await harness.close();
  await system.end();
  valkey.disconnect();
});

interface MeStore {
  readonly id: string;
  readonly entitlements: Entitlements;
  readonly flags: Record<string, boolean>;
}

async function me(person: Person): Promise<{ stores: MeStore[]; flags: Record<string, boolean> }> {
  const reply = await harness.call('GET', '/admin/v1/me', { cookie: person.cookie });
  expect(reply.status).toBe(200);
  return reply.body as { stores: MeStore[]; flags: Record<string, boolean> };
}

function userUuid(person: Person): Uuid {
  const decoded = decodeTypeId('usr', person.userId);
  if (!decoded.ok) throw new Error(`not a user id: ${person.userId}`);
  return decoded.value;
}

/** Runs `pnpm flags` as its own process against the test services. */
async function flags(...args: string[]): Promise<string> {
  const { stdout } = await run(process.execPath, [FLAGS_SCRIPT, ...args], {
    // Only what the command reads: it starts from the defaults of apps/api/.env.example.
    env: {
      APP_ENV: 'test',
      DATABASE_URL: services.database.runtime,
      VALKEY_URL: services.valkeyUrl,
    },
  });
  return stdout;
}

/** Waits for the running API to show what `check` expects, for at most two seconds. */
async function eventually(check: () => Promise<boolean>): Promise<boolean> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await check()) return true;
    await sleep(50);
  }
  return false;
}

async function flagIn(merchant: Merchant, key: string): Promise<boolean | undefined> {
  const store = (await me(merchant)).stores.find(({ id }) => id === merchant.storeId);
  return store?.flags[key];
}

describe('plans and entitlements (P1.7.1, P1.7.2)', () => {
  it('seeds the four development plans, each within the entitlement vocabulary', async () => {
    const { rows } = await system.query<{ code: string; entitlements: unknown }>(
      'select code, entitlements from platform.plans where version = 1 order by code',
    );

    expect(rows.map(({ code }) => code)).toEqual(['enterprise', 'growth', 'pro', 'starter']);
    for (const { code, entitlements } of rows) {
      expect(Entitlements.safeParse(entitlements).success, code).toBe(true);
    }
  });

  it('starts every new store trialing, and shows what its plan allows in GET /me', async () => {
    const merchant = await harness.merchantWithStore('trial');

    const { rows } = await system.query<{ status: string; code: string; days: number }>(
      `select s.status, p.code,
              extract(epoch from s.trial_ends_at - st.created_at) / 86400 as days
         from platform.subscriptions s
         join platform.plans p on p.id = s.plan_id
         join platform.stores st on st.id = s.store_id
        where s.store_id = $1`,
      [merchant.storeUuid],
    );
    const growth = await system.query<{ entitlements: Entitlements }>(
      "select entitlements from platform.plans where code = 'growth' and version = 1",
    );

    expect(rows).toEqual([{ status: 'trialing', code: 'growth', days: '14.0000000000000000' }]);
    expect((await me(merchant)).stores[0]?.entitlements).toEqual(growth.rows[0]?.entitlements);
  });

  it('refuses a store beyond the organization’s stores.max, naming the entitlement', async () => {
    const merchant = await harness.merchantWithStore('limited');
    const create = (handle: string) =>
      harness.call('POST', `/admin/v1/organizations/${merchant.organizationId}/stores`, {
        cookie: merchant.cookie,
        body: {
          name: 'Another',
          handle,
          countryCode: 'DE',
          currencyCode: 'EUR',
          timezone: 'Europe/Berlin',
          defaultLocale: 'de',
        },
      });
    const suffix = randomUUID().slice(0, 8);

    expect((await create(`second-${suffix}`)).status).toBe(201);
    expect((await create(`third-${suffix}`)).status).toBe(201);
    const fourth = await create(`fourth-${suffix}`);

    expect(fourth.status).toBe(403);
    expect(fourth.body).toMatchObject({
      code: 'plan_limit_exceeded',
      meta: { entitlement: 'stores.max', limit: 3 },
    });
  });

  it('applies an override once its store is invalidated, and drops it when it expires', async () => {
    const merchant = await harness.merchantWithStore('override');
    const staffMax = async () => (await me(merchant)).stores[0]?.entitlements['staff.max'];
    expect(await staffMax()).toBe(5);

    await system.query(
      `insert into platform.entitlement_overrides
         (store_id, key, value, reason, expires_at, created_at, updated_at)
       values ($1, 'staff.max', '25', 'Agency pilot', null, now(), now()),
              ($1, 'api.access', 'true', 'Expired pilot', now() - interval '1 day', now(), now())`,
      [merchant.storeUuid],
    );
    expect(await staffMax()).toBe(5);
    await harness.api.get(EntitlementsService).invalidate(merchant.storeUuid);

    const store = (await me(merchant)).stores[0];
    expect(store?.entitlements['staff.max']).toBe(25);
    expect(store?.entitlements['api.access']).toBe(false);
  });
});

// Each `pnpm flags` is a Node.js process of its own, about two seconds on an idle machine.
const SPAWNING = { timeout: 120_000 };

describe('feature flags without a deployment (P1.7.3, P1.7.4)', () => {
  it(
    'follows `pnpm flags` in the running API: a store, a share, everyone, then off',
    SPAWNING,
    async () => {
      const key = `verify_${randomUUID().slice(0, 8)}`;
      const first = await harness.merchantWithStore('flag-a');
      const second = await harness.merchantWithStore('flag-b');
      expect(await flagIn(first, key)).toBeUndefined();

      await flags(
        'set',
        key,
        '--description',
        'Verify of P1-WP7',
        '--on',
        '--stores',
        first.storeId,
      );
      expect(await eventually(async () => (await flagIn(first, key)) === true)).toBe(true);
      expect(await flagIn(second, key)).toBe(false);

      await flags('set', key, '--percentage', '100');
      expect(await eventually(async () => (await flagIn(second, key)) === true)).toBe(true);

      await flags('set', key, '--everyone');
      expect(await eventually(async () => (await me(first)).flags[key] === true)).toBe(true);

      expect(await flags('set', key, '--off')).toContain(`off  ${key}  everyone`);
      expect(await eventually(async () => (await flagIn(first, key)) === false)).toBe(true);
      expect(await flagIn(second, key)).toBe(false);

      await flags('remove', key);
      expect(await eventually(async () => (await flagIn(first, key)) === undefined)).toBe(true);
    },
  );

  it('turns a staff-only flag on for platform staff alone', SPAWNING, async () => {
    const key = `staff_${randomUUID().slice(0, 8)}`;
    const operator = await harness.merchantWithStore('flag-staff');
    const merchant = await harness.merchantWithStore('flag-merchant');
    await system.query(
      `insert into platform.platform_staff (user_id, role, is_active, created_at, updated_at)
       values ($1, 'support', true, now(), now())`,
      [userUuid(operator)],
    );
    // What the platform CLI does after it creates staff (P1-WP9).
    await valkey.publish(
      INVALIDATION_CHANNEL,
      invalidationMessage(STAFF_TOPIC, userUuid(operator)),
    );

    await flags('set', key, '--description', 'Staff preview', '--on', '--staff');

    expect(await eventually(async () => (await me(operator)).flags[key] === true)).toBe(true);
    expect(await flagIn(operator, key)).toBe(true);
    expect((await me(merchant)).flags[key]).toBe(false);
    expect(await flagIn(merchant, key)).toBe(false);
  });

  it('records every change in the platform audit log, with who made it', SPAWNING, async () => {
    const key = `audited_${randomUUID().slice(0, 8)}`;
    await flags('set', key, '--description', 'Audited', '--on');
    await flags('remove', key);

    const { rows } = await system.query<{
      action: string;
      summary: { key: string; enabled: boolean; operator: string };
    }>(
      `select action, summary from platform.audit_logs
        where resource_type = 'feature_flag' and summary->>'key' = $1 order by occurred_at`,
      [key],
    );

    expect(rows.map(({ action }) => action)).toEqual([
      'feature_flag.created',
      'feature_flag.removed',
    ]);
    expect([rows[0]?.summary.key, rows[0]?.summary.enabled]).toEqual([key, true]);
    expect(rows[0]?.summary.operator).not.toBe('');
  });
});
