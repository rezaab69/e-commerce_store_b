// Stores' own domains end to end (P5-WP7; DOM-002 to DOM-004): the merchant adds a hostname, the
// worker finds its records with the stand-in of a developer's machine, and the Storefront API serves
// the store there, and only there. Real PostgreSQL and Valkey; the DNS of the real provider is
// tested in `edge-domains.test.ts`.
import { parseKeyRing, SERVICE_TOKEN, signToken } from '@sb/contracts/signed-token';
import { systemClock } from '@sb/core';
import { createDatabase } from '@sb/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { LOCAL_DEFAULTS } from '../../env.ts';
import { StoreStatusChanger } from '../../system/store-status.ts';

const { database } = inject('testServices');

let harness: Harness;
let system: Pool;
let merchant: Merchant;
let rival: Merchant;

const admin = (owner: Merchant, method: string, suffix = '', body?: unknown) =>
  harness.call(method, `/admin/v1/stores/${owner.storeId}/domains${suffix}`, {
    cookie: owner.cookie,
    ...(body === undefined ? {} : { body }),
  });

/** What the storefront learns about a host. */
async function servedAt(host: string): Promise<{ id: unknown; primaryDomain: unknown } | null> {
  const keys = parseKeyRing(LOCAL_DEFAULTS.STOREFRONT_SERVICE_KEYS);
  const token = signToken(SERVICE_TOKEN, keys, { host }, systemClock.now());
  const reply = await harness.call('GET', '/storefront/v1/store', {
    headers: { authorization: `Bearer ${token}` },
  });
  if (reply.status === 404) return null;
  expect(reply.status, reply.text).toBe(200);
  return { id: reply.body.id, primaryDomain: reply.body.primaryDomain };
}

/** The domain once the worker has looked at it. */
async function looked(owner: Merchant, id: string): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const { body } = await admin(owner, 'GET', `/${id}`);
    if (body.lastCheckedAt !== null) return body;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The worker did not look at the domain within ten seconds');
}

async function added(owner: Merchant, hostname: string): Promise<Record<string, unknown>> {
  const reply = await admin(owner, 'POST', '', { hostname });
  expect(reply.status, reply.text).toBe(201);
  return looked(owner, String(reply.body.id));
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  merchant = await harness.merchantWithStore('domains');
  rival = await harness.merchantWithStore('domains-rival');
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

describe('a store’s own domain', () => {
  it('is verified by the worker, then serves the store and can be primary', async () => {
    const reply = await admin(merchant, 'POST', '', { hostname: 'https://WWW.Brand.localhost/x' });
    expect(reply.status, reply.text).toBe(201);
    expect(reply.body).toMatchObject({
      hostname: 'www.brand.localhost',
      status: 'pending',
      isPrimary: false,
    });
    expect((reply.body.records as { name: string }[])[0]?.name).toBe(
      '_storebuilder.www.brand.localhost',
    );
    const id = String(reply.body.id);
    expect(await looked(merchant, id)).toMatchObject({
      status: 'verified',
      certificate: 'active',
      problem: null,
    });
    const free = `${merchant.handle}.stores.localhost`;
    expect(await servedAt('www.brand.localhost')).toEqual({
      id: merchant.storeId,
      primaryDomain: free,
    });
    const primary = await admin(merchant, 'POST', `/${id}/primary`);
    expect(primary.status, primary.text).toBe(200);
    expect(await servedAt(free)).toMatchObject({ primaryDomain: 'www.brand.localhost' });
    const list = await admin(merchant, 'GET');
    expect(
      (list.body.data as Record<string, unknown>[]).map(({ kind, isPrimary }) => [kind, isPrimary]),
    ).toEqual([
      ['platform', false],
      ['custom', true],
    ]);
  });

  it('is refused to another store while it is verified, and free once removed', async () => {
    const taken = await admin(rival, 'POST', '', { hostname: 'www.brand.localhost' });
    expect(taken.status).toBe(409);
    expect(taken.body.errors).toMatchObject([{ path: 'hostname', code: 'taken' }]);
    // The database refuses it too, whatever the code does (DOM-004).
    await expect(
      system.query(
        `insert into platform.domains (store_id, hostname, kind, is_primary, verification_status,
           tls_status, created_at, updated_at)
         values ($1, 'www.brand.localhost', 'custom', false, 'verified', 'active', now(), now())`,
        [rival.storeUuid],
      ),
    ).rejects.toThrow('domains_one_verified_per_hostname_idx');

    const list = await admin(merchant, 'GET');
    const [free, own] = list.body.data as { id: string }[];
    expect((await admin(merchant, 'DELETE', `/${String(free?.id)}`)).status).toBe(409);
    expect((await admin(merchant, 'DELETE', `/${String(own?.id)}`)).status).toBe(204);
    expect(await servedAt('www.brand.localhost')).toBeNull();
    const { rows } = await system.query<{ type: string }>(
      `select type from platform.outbox_events where store_id = $1 and type like 'domain.%'
        order by id`,
      [merchant.storeUuid],
    );
    expect(rows.map(({ type }) => type)).toEqual([
      'domain.verified',
      'domain.primary_changed',
      'domain.primary_changed',
      'domain.removed',
    ]);
    expect(await added(rival, 'www.brand.localhost')).toMatchObject({ status: 'verified' });
  });

  it('says what is missing, and serves nobody without proof', async () => {
    expect(await added(merchant, 'unproven.brand.localhost')).toMatchObject({
      status: 'pending',
      problem: 'ownership_missing',
    });
    expect(await servedAt('unproven.brand.localhost')).toBeNull();
    const unrouted = await added(merchant, 'unrouted.brand.localhost');
    expect(unrouted).toMatchObject({ status: 'verified', problem: 'not_routed' });
    expect((await admin(merchant, 'POST', `/${String(unrouted.id)}/primary`)).status).toBe(409);
    // Asked again, it is looked at again.
    const again = await admin(merchant, 'POST', `/${String(unrouted.id)}/verify`);
    expect(again.status).toBe(202);
    for (const hostname of ['stores.localhost', 'x.stores.localhost', 'www.example.com', 'nope']) {
      expect((await admin(merchant, 'POST', '', { hostname })).status, hostname).toBe(422);
    }
  });

  it('goes to whoever proves it first when two ask at once', async () => {
    const hostname = 'contested.localhost';
    const asked = await Promise.all(
      [merchant, rival].map((owner) => admin(owner, 'POST', '', { hostname })),
    );
    // Whoever is second is refused at once, or by the worker.
    const outcomes = await Promise.all(
      asked.map(async (reply, index) => {
        if (reply.status !== 201) return 'refused';
        const owner = index === 0 ? merchant : rival;
        const { status } = await looked(owner, String(reply.body.id)).catch(() => ({
          status: 'waiting',
        }));
        return status;
      }),
    );
    expect(outcomes.filter((status) => status === 'verified')).toHaveLength(1);
  });

  it('is released when the store closes', async () => {
    const db = createDatabase({
      url: database.runtime,
      applicationName: 'domains-test',
      maxConnections: 1,
      onIdleError: () => undefined,
    });
    const closed = await new StoreStatusChanger(db.db, 'stores.localhost', systemClock).change({
      storeId: rival.storeUuid,
      to: 'closed',
      reason: 'Test',
      operator: 'test',
    });
    await db.close();
    expect(closed.ok).toBe(true);
    await expect
      .poll(async () => ((await admin(rival, 'GET')).body.data as unknown[]).length, {
        timeout: 10_000,
      })
      .toBe(1);
    expect(await servedAt('www.brand.localhost')).toBeNull();
  });
});
