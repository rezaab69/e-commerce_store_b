// The demo seed (P1.9.2) against a migrated database: a demo organization with three provisioned
// stores and a user for each store role, the large store's 10,000 products (P2.2.6), and nothing
// new on a second run.
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, inject, it } from 'vitest';

import { DEMO_PASSWORD_HASH, DEMO_STORES, DEMO_USERS } from './seed/demo.ts';
import { LARGE_CATALOG_SIZE, LARGE_STORE_HANDLE } from './seed/large-catalog.ts';
import { runSeeds } from './seed/seed.ts';
import { seedSteps } from './seed/steps.ts';
import { createSystemDatabase } from './system.ts';

const { database } = inject('testServices');
const system = createSystemDatabase({
  url: database.system,
  applicationName: 'sb-test-seed-demo',
  onIdleError: () => undefined,
});
const steps = seedSteps({ storesDomain: 'stores.example.test' });

afterAll(async () => {
  await system.close();
});

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return (await system.db.execute(query)).rows as T[];
}

/** Everything the seed writes, to compare two runs. */
async function snapshot(): Promise<unknown[]> {
  return rows(sql`
    select o.id as organization, s.id as store, s.handle, d.hostname, sub.status as subscription,
           (select count(*) from platform.store_members m where m.store_id = s.id) as members,
           (select count(*) from tenant.store_settings x where x.store_id = s.id) as settings,
           (select count(*) from tenant.store_counters c where c.store_id = s.id) as counters,
           (select count(*) from tenant.products p where p.store_id = s.id) as products,
           (select count(*) from tenant.product_variants v where v.store_id = s.id) as variants,
           (select count(*) from tenant.locations l
             where l.store_id = s.id and l.is_default) as locations,
           (select count(*) from tenant.shipping_zones z where z.store_id = s.id) as zones,
           (select count(*) from tenant.shipping_rates r where r.store_id = s.id) as rates,
           (select count(*) from tenant.tax_rates t where t.store_id = s.id) as taxes,
           (select count(*) from tenant.inventory_levels i where i.store_id = s.id) as levels
      from platform.organizations o
      join platform.stores s on s.organization_id = o.id
      join platform.domains d on d.store_id = s.id
      join platform.subscriptions sub on sub.store_id = s.id
     where o.name = 'Demo Company'
     order by s.handle`);
}

describe('the demo seed', () => {
  it('creates the demo organization with three provisioned stores, once', async () => {
    await runSeeds(steps, system.db);
    const first = await snapshot();
    await runSeeds(steps, system.db);

    expect(first).toMatchObject(
      // In the snapshot's order: by handle.
      DEMO_STORES.map(({ handle }) => handle)
        .sort()
        .map((handle) => ({
          handle,
          hostname: `${handle}.stores.example.test`,
          // Paid for, so that the demo is never stopped (P7-WP3).
          subscription: 'active',
          // The staff work in the first store.
          members: handle === DEMO_STORES[0].handle ? String(DEMO_USERS.length) : '1',
          settings: '1',
          counters: '2',
          // A quarter of the large store's products have six variants, the rest one.
          products: handle === LARGE_STORE_HANDLE ? String(LARGE_CATALOG_SIZE) : '0',
          variants: handle === LARGE_STORE_HANDLE ? '22500' : '0',
          // Every store has its default location, and every variant a level there.
          locations: '1',
          zones: '1',
          rates: '3',
          taxes: '2',
          levels: handle === LARGE_STORE_HANDLE ? '22500' : '0',
        })),
    );
    expect(await snapshot()).toEqual(first);
  });

  it('leaves the shipping and taxes someone set up as they are', async () => {
    await runSeeds(steps, system.db);
    await system.db.execute(sql`update tenant.shipping_zones set name = 'Mine'`);
    await system.db.execute(sql`delete from tenant.tax_rates where name = 'MwSt'`);
    const zones = () => rows(sql`select id, name from tenant.shipping_zones order by id`);
    const taxes = () => rows(sql`select id, name from tenant.tax_rates order by id`);
    const before = [await zones(), await taxes()];
    await runSeeds(steps, system.db);
    expect([await zones(), await taxes()]).toEqual(before);
  });

  it('has a verified, active user for each store role, with that role in the first store', async () => {
    await runSeeds(steps, system.db);
    const shared = await rows<{ key: string }>(
      sql`select key from platform.roles where store_id is null order by key`,
    );
    const members = await rows<{
      email: string;
      role: string;
      hash: string;
      verified: boolean;
    }>(sql`
      select u.email, r.key as role, u.password_hash as hash,
             u.email_verified_at is not null and u.status = 'active' as verified
        from platform.store_members m
        join platform.stores s on s.id = m.store_id
        join platform.users u on u.id = m.user_id
        join platform.roles r on r.id = m.role_id
       where s.handle = ${DEMO_STORES[0].handle}
       order by r.key`);

    expect(members.map(({ role }) => role)).toEqual(shared.map(({ key }) => key));
    expect(members.every(({ hash, verified }) => hash === DEMO_PASSWORD_HASH && verified)).toBe(
      true,
    );
  });
});
