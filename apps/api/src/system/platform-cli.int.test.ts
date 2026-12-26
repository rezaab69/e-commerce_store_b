// The platform operations CLI (P1-WP9) end to end: `pnpm platform` and `pnpm db:seed` run as
// processes of their own, as an operator runs them, against the API and the worker with PostgreSQL
// and Valkey in containers. Every command leaves an audit entry naming the operator; a status
// change goes through the store lifecycle and announces itself; a staff change reaches the running
// API at once through the invalidation it publishes (Verify of P1-WP9).
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { userInfo } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';

import { decodeTypeId, type Uuid } from '@sb/core';
import { Queue } from 'bullmq';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, type Person, startHarness } from '../../test/api-harness.ts';

const run = promisify(execFile);
const services = inject('testServices');
const PLATFORM_SCRIPT = fileURLToPath(new URL('../../scripts/platform.ts', import.meta.url));
const FLAGS_SCRIPT = fileURLToPath(new URL('../../scripts/flags.ts', import.meta.url));
const DB_CLI = fileURLToPath(new URL('../../../../packages/db/src/cli.ts', import.meta.url));
const OPERATOR = userInfo().username;
// nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password -- the published password of the local demo accounts
const DEMO_PASSWORD = 'storebuilder-demo';
const SPAWNING = { timeout: 120_000 };

let harness: Harness;
const system = new pg.Pool({ connectionString: services.database.system });

beforeAll(async () => {
  harness = await startHarness();
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

interface Outcome {
  readonly code: number;
  readonly stdout: string;
}

/** Runs `pnpm platform` against the test services, with its exit code and output. */
async function platform(args: readonly string[]): Promise<Outcome> {
  try {
    const { stdout } = await run(process.execPath, [PLATFORM_SCRIPT, ...args], {
      // Every setting explicit: in test, unset ones default to the local services.
      env: {
        APP_ENV: 'test',
        DATABASE_URL: services.database.runtime,
        SYSTEM_DATABASE_URL: services.database.system,
        VALKEY_URL: services.valkeyUrl,
      },
    });
    return { code: 0, stdout };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string };
    if (typeof failed.code !== 'number') throw error;
    return { code: failed.code, stdout: failed.stdout ?? '' };
  }
}

async function flags(...args: string[]): Promise<void> {
  await run(process.execPath, [FLAGS_SCRIPT, ...args], {
    env: {
      APP_ENV: 'test',
      DATABASE_URL: services.database.runtime,
      VALKEY_URL: services.valkeyUrl,
    },
  });
}

function uuidOf(prefix: 'usr', id: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new Error(`not a ${prefix} id: ${id}`);
  return decoded.value;
}

async function audit(action: string, resourceId: Uuid | null, query?: string) {
  const { rows } = await system.query<{
    actor_type: string;
    summary: Record<string, unknown>;
    store_id: string | null;
  }>(
    `select actor_type, summary, store_id from platform.audit_logs
      where action = $1
        and resource_id is not distinct from $2
        and ($3::text is null or summary->>'query' = $3)
      order by occurred_at`,
    [action, resourceId, query ?? null],
  );
  return rows;
}

interface MeStore {
  readonly id: string;
  readonly organizationId: string;
  readonly handle: string;
  readonly status: string;
  readonly role: { readonly key: string };
  readonly flags: Record<string, boolean>;
}

async function me(person: Person): Promise<{ stores: MeStore[]; flags: Record<string, boolean> }> {
  const reply = await harness.call('GET', '/admin/v1/me', { cookie: person.cookie });
  expect(reply.status).toBe(200);
  return reply.body as { stores: MeStore[]; flags: Record<string, boolean> };
}

/** Waits for `check` to hold, for at most two seconds. */
async function eventually(check: () => Promise<boolean>): Promise<boolean> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await check()) return true;
    await sleep(50);
  }
  return false;
}

describe('finding and showing (P1.9.1)', () => {
  let merchant: Merchant;
  let handle: string;

  beforeAll(async () => {
    merchant = await harness.merchantWithStore('cli-find');
    handle = (await me(merchant)).stores[0]?.handle ?? '';
  });

  it(
    'finds stores by handle, hostname and organization, and audits each search',
    SPAWNING,
    async () => {
      const byHandle = await platform(['stores', 'find', handle]);
      const byHostname = await platform([
        'stores',
        'find',
        `${handle}.${harness.env.STORES_DOMAIN}`,
      ]);
      const byOrganization = await platform(['stores', 'find', merchant.organizationId]);

      for (const outcome of [byHandle, byHostname, byOrganization]) {
        expect(outcome.code).toBe(0);
        expect(outcome.stdout).toContain(`${merchant.storeId}  ${handle}  trial`);
      }
      expect(await audit('store.searched', null, handle)).toEqual([
        {
          actor_type: 'system',
          summary: { query: handle, results: 1, operator: OPERATOR },
          store_id: null,
        },
      ]);
    },
  );

  it(
    'finds organizations by a member’s address, and says when nothing matches',
    SPAWNING,
    async () => {
      const found = await platform(['organizations', 'find', merchant.email]);
      const nothing = await platform(['organizations', 'find', `nobody-${randomUUID()}`]);

      expect(found.stdout).toContain(`${merchant.organizationId}  `);
      expect(found.stdout).toContain(`owner ${merchant.email}  1 store(s)`);
      expect(nothing.code).toBe(0);
      expect(nothing.stdout).toContain('No organization matches');
    },
  );

  it('shows a store with its plan, domain and members, and audits the view', SPAWNING, async () => {
    const shown = await platform(['stores', 'show', merchant.storeId]);

    expect(shown.code).toBe(0);
    expect(shown.stdout).toContain(`  handle         ${handle}\n`);
    expect(shown.stdout).toMatch(/ {2}plan {11}growth v\d+, trialing until /);
    expect(shown.stdout).toContain(
      `  domain         ${handle}.${harness.env.STORES_DOMAIN}  platform, primary, verified, TLS active`,
    );
    expect(shown.stdout).toContain('  members        1 store member(s), 1 organization member(s)');
    expect(await audit('store.viewed', merchant.storeUuid)).toEqual([
      { actor_type: 'system', summary: { operator: OPERATOR }, store_id: merchant.storeUuid },
    ]);
  });

  it('queues a rebuild of a store’s automated collections, audited', SPAWNING, async () => {
    const outcome = await platform(['collections', 'rebuild', handle]);
    expect(outcome).toEqual({
      code: 0,
      stdout: `${merchant.storeId} has no automated collections.\n`,
    });
    const [entry, ...more] = await audit('collections.rebuild_requested', merchant.storeUuid);
    expect(more).toEqual([]);
    expect(entry?.summary.collections).toBe(0);
    expect(typeof entry?.summary.operator).toBe('string');
  });

  it('queues a reindex of a store’s products, and of every store, audited', SPAWNING, async () => {
    const store = await platform(['search', 'reindex', handle]);
    expect(store.code).toBe(0);
    expect(store.stdout).toMatch(
      new RegExp(`^${merchant.storeId}: reindex [a-z0-9]+ queued\\.\n$`, 'u'),
    );
    const [entry] = await audit('search.reindex_requested', merchant.storeUuid);
    expect(entry?.summary).toMatchObject({ scope: 'store' });
    expect(entry?.store_id).toBe(merchant.storeUuid);

    const all = await platform(['search', 'reindex', '--all']);
    expect(all.code).toBe(0);
    const entries = await audit('search.reindex_requested', null);
    expect(entries.at(-1)?.summary).toMatchObject({ scope: 'all' });

    // The worker swaps the new index in; later files' reindexes must not find this one running.
    const reindex = /^Reindex ([a-z0-9]+) /u.exec(all.stdout)?.[1];
    const queue = new Queue('search-index', {
      connection: { url: services.valkeyUrl },
      prefix: 'queue',
    });
    try {
      for (;;) {
        const finish = await queue.getJob(`search-reindex-all-${String(reindex)}-finish`);
        if ((await finish?.getState()) === 'completed') break;
        await sleep(200);
      }
    } finally {
      await queue.close();
    }
  });

  it('reports a store it cannot find with exit code 1', SPAWNING, async () => {
    expect(await platform(['stores', 'show', `missing-${randomUUID().slice(0, 8)}`])).toMatchObject(
      {
        code: 1,
      },
    );
  });
});

describe('installing the default theme (P3.2.3)', () => {
  it(
    'installs it in a store that has none, once, and audits the request and the install',
    SPAWNING,
    async () => {
      const merchant = await harness.merchantWithStore('cli-themes');
      // A store from before themes: the provisioning step installed one, so it goes.
      await system.query('delete from tenant.theme_instances where store_id = $1', [
        merchant.storeUuid,
      ]);
      const handle = (await me(merchant)).stores[0]?.handle ?? '';

      const installed = await platform(['themes', 'install-default', handle]);
      expect(installed).toEqual({
        code: 0,
        stdout: `${merchant.storeId}: the default theme is installed and published.\n`,
      });
      const { rows } = await system.query<{ name: string; role: string; templates: number }>(
        `select i.name, i.role, count(t.key)::int as templates
           from tenant.theme_instances i
           join tenant.theme_templates t on t.store_id = i.store_id and t.theme_instance_id = i.id
          where i.store_id = $1 group by i.id`,
        [merchant.storeUuid],
      );
      expect(rows).toEqual([{ name: 'Base', role: 'published', templates: 14 }]);
      expect(await audit('themes.install_default_requested', merchant.storeUuid)).toEqual([
        expect.objectContaining({ summary: { scope: 'store', operator: OPERATOR } }),
      ]);
      expect(await audit('themes.default_installed', merchant.storeUuid)).toEqual([
        expect.objectContaining({ summary: { operator: OPERATOR }, store_id: merchant.storeUuid }),
      ]);

      const again = await platform(['themes', 'install-default', handle]);
      expect(again).toEqual({
        code: 0,
        stdout: `${merchant.storeId} has a published theme already.\n`,
      });
      const all = await platform(['themes', 'install-default', '--all']);
      expect(all.code).toBe(0);
      expect(all.stdout).toMatch(/^Default theme installed in \d+ of \d+ store\(s\)\.\n$/u);
      expect(await audit('themes.default_installed', merchant.storeUuid)).toHaveLength(1);
      expect((await audit('themes.install_default_requested', null)).at(-1)?.summary).toEqual({
        scope: 'all',
        operator: OPERATOR,
      });
    },
  );
});

describe('changing a store’s status (P1.9.1)', () => {
  it(
    'suspends and reinstates through the lifecycle, with the reason in the audit log',
    SPAWNING,
    async () => {
      const merchant = await harness.merchantWithStore('cli-status');

      const suspended = await platform([
        'stores',
        'set-status',
        merchant.storeId,
        'suspended',
        '--reason',
        'Abuse report 42',
      ]);
      const statusSeen = (await me(merchant)).stores[0]?.status;
      const reinstated = await platform([
        'stores',
        'set-status',
        merchant.storeId,
        'active',
        '--reason',
        'Resolved',
      ]);

      expect(suspended.code).toBe(0);
      expect(suspended.stdout).toContain(`${merchant.storeId}: trial → suspended.`);
      expect(statusSeen).toBe('suspended');
      expect(reinstated.stdout).toContain(': suspended → active.');
      expect((await me(merchant)).stores[0]?.status).toBe('active');
      expect(
        (await audit('store.status_changed', merchant.storeUuid)).map(({ summary }) => summary),
      ).toEqual([
        { from: 'trial', to: 'suspended', reason: 'Abuse report 42', operator: OPERATOR },
        { from: 'suspended', to: 'active', reason: 'Resolved', operator: OPERATOR },
      ]);
      const events = await system.query<{ count: string }>(
        `select count(*) from platform.outbox_events
        where aggregate_id = $1 and type = 'store.status_changed'`,
        [merchant.storeUuid],
      );
      expect(events.rows[0]?.count).toBe('2');
    },
  );

  it(
    'refuses a transition the lifecycle forbids, and a change without a reason',
    SPAWNING,
    async () => {
      const merchant = await harness.merchantWithStore('cli-refused');
      await platform(['stores', 'set-status', merchant.storeId, 'suspended', '--reason', 'Fraud']);

      const refused = await platform([
        'stores',
        'set-status',
        merchant.storeId,
        'past_due',
        '--reason',
        'Not allowed',
      ]);
      const unexplained = await platform(['stores', 'set-status', merchant.storeId, 'active']);

      expect(refused).toEqual({
        code: 1,
        stdout: 'A suspended store cannot become past_due.\n',
      });
      expect(unexplained.code).toBe(2);
      expect((await me(merchant)).stores[0]?.status).toBe('suspended');
      expect(await audit('store.status_changed', merchant.storeUuid)).toHaveLength(1);
    },
  );
});

describe('platform staff (P1.9.1)', () => {
  it(
    'grants and revokes staff, audited, and the running API follows at once',
    SPAWNING,
    async () => {
      const key = `cli_staff_${randomUUID().slice(0, 8)}`;
      const operator = await harness.merchantWithStore('cli-staff');
      const userId = uuidOf('usr', operator.userId);
      await flags('set', key, '--description', 'Staff preview', '--on', '--staff');
      // Read once, so the API caches "not staff" for this user.
      expect(await eventually(async () => (await me(operator)).flags[key] === false)).toBe(true);

      const granted = await platform(['staff', 'grant', operator.email, 'support']);

      expect(granted).toEqual({
        code: 0,
        stdout: `${operator.email} is platform staff: support.\n`,
      });
      // Within the staff cache's 60 s only the invalidation explains the change.
      expect(await eventually(async () => (await me(operator)).flags[key] === true)).toBe(true);
      expect((await platform(['staff', 'list'])).stdout).toContain(
        `${operator.email}  support  active`,
      );

      const revoked = await platform(['staff', 'revoke', operator.email]);

      expect(revoked.code).toBe(0);
      expect(await eventually(async () => (await me(operator)).flags[key] === false)).toBe(true);
      expect((await audit('platform_staff.granted', userId)).map(({ summary }) => summary)).toEqual(
        [{ email: operator.email, role: 'support', operator: OPERATOR }],
      );
      expect((await audit('platform_staff.revoked', userId)).map(({ summary }) => summary)).toEqual(
        [{ email: operator.email, role: 'support', operator: OPERATOR }],
      );
      await flags('remove', key);
    },
  );

  it('refuses an unknown role or account, writing nothing', SPAWNING, async () => {
    const person = await harness.merchantWithStore('cli-staff-refused');

    expect(await platform(['staff', 'grant', person.email, 'owner'])).toMatchObject({ code: 1 });
    expect(
      await platform(['staff', 'grant', `nobody-${randomUUID()}@example.test`, 'support']),
    ).toEqual({ code: 1, stdout: 'Account not found.\n' });
    const { rows } = await system.query(
      'select 1 from platform.platform_staff where user_id = $1',
      [uuidOf('usr', person.userId)],
    );
    expect(rows).toEqual([]);
  });
});

describe('resetting a lost second factor (P7.5.1)', () => {
  it('ends the sessions and leaves the password alone', SPAWNING, async () => {
    const person = await harness.merchantWithStore('lost-phone');
    const userId = uuidOf('usr', person.userId);
    const reset = ['accounts', 'reset-mfa', person.email, '--reason', 'Called back'];
    expect(await platform(reset)).toMatchObject({ code: 1 });
    await system.query(
      `insert into platform.user_mfa (user_id, secret_encrypted, secret_key_id, created_at, confirmed_at)
       values ($1, 'x', 'local', now(), now())`,
      [userId],
    );

    expect(await platform(reset)).toMatchObject({ code: 0 });

    expect((await harness.call('GET', '/admin/v1/me', { cookie: person.cookie })).status).toBe(401);
    expect(await audit('user.mfa_reset', userId)).toMatchObject([
      { actor_type: 'system', summary: { reason: 'Called back', operator: OPERATOR } },
    ]);
  });
});

describe('the demo seed (P1.9.2)', () => {
  it('signs each demo user in with their role in Demo Lamps', SPAWNING, async () => {
    const env = {
      SYSTEM_DATABASE_URL: services.database.system,
      STORES_DOMAIN: harness.env.STORES_DOMAIN,
    };
    await run(process.execPath, [DB_CLI, 'seed'], { env });
    await run(process.execPath, [DB_CLI, 'seed'], { env });

    const roles: Record<string, string> = {};
    for (const user of [
      'owner',
      'admin',
      'catalog',
      'fulfillment',
      'marketing',
      'design',
      'analyst',
    ]) {
      const person = await harness.signIn(`${user}@demo.example`, DEMO_PASSWORD);
      const lamps = (await me(person)).stores.find(({ handle }) => handle === 'demo-lamps');
      roles[user] = lamps?.role.key ?? 'none';
    }
    const owner = await harness.signIn('owner@demo.example', DEMO_PASSWORD);

    expect(roles).toEqual({
      owner: 'owner',
      admin: 'admin',
      catalog: 'catalog_manager',
      fulfillment: 'order_fulfiller',
      marketing: 'marketer',
      design: 'designer',
      analyst: 'analyst',
    });
    // The owner owns every demo store, the large one included (P2-WP2).
    expect((await me(owner)).stores.map(({ handle }) => handle).sort()).toEqual([
      'demo-lamps',
      'demo-large',
      'demo-tees',
    ]);
    const shown = await platform(['stores', 'show', `demo-tees.${harness.env.STORES_DOMAIN}`]);
    expect(shown.stdout).toContain('  locale         DE  EUR  Europe/Berlin  de');
    const organizationId = (await me(owner)).stores[0]?.organizationId ?? '';
    expect(shown.stdout).toContain(`organization   Demo Company  ${organizationId}  active`);
  });
});
