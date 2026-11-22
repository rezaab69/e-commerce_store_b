import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import { tenancyTestbed, type TenancyTestbed } from '../test-support/testbed.ts';
import { createTenancyUseCases, type TenancyUseCases } from './use-cases.ts';

const ada = '0190f8a4-3b2c-7d6e-8f00-00000000000a' as Uuid;
const bob = '0190f8a4-3b2c-7d6e-8f00-00000000000b' as Uuid;
const eve = '0190f8a4-3b2c-7d6e-8f00-00000000000e' as Uuid;
const transaction = {} as ControlTransaction;

const storeInput = {
  name: 'Northwind Lamps',
  handle: 'northwind',
  countryCode: 'DE',
  currencyCode: 'EUR',
  timezone: 'Europe/Berlin',
  defaultLocale: 'de',
};

interface World {
  readonly bed: TenancyTestbed;
  readonly useCases: TenancyUseCases;
  readonly organizationId: Uuid;
}

/** Ada has signed up and owns an organization; Bob is a plain member of it. */
async function world(): Promise<World> {
  const bed = tenancyTestbed();
  const useCases = createTenancyUseCases(bed.deps);
  await useCases.createAccountOrganization.execute(transaction, {
    userId: ada,
    email: 'ada@example.com',
    name: 'Ada Lovelace',
    now: bed.clock.now(),
  });
  const [organization] = bed.store.organizations.values();
  if (organization === undefined) throw new Error('no organization');
  bed.store.members.push({ organizationId: organization.id, userId: bob, role: 'member' });
  return { bed, useCases, organizationId: organization.id };
}

describe('organizations (TEN-001)', () => {
  it('creates the account’s organization, owned by the new user', async () => {
    const { bed, organizationId } = await world();

    expect(bed.store.organizations.get(organizationId)).toMatchObject({
      name: 'Ada Lovelace',
      billingEmail: 'ada@example.com',
      countryCode: null,
      status: 'active',
      ownerUserId: ada,
    });
    expect(bed.store.members[0]).toEqual({ organizationId, userId: ada, role: 'owner' });
  });

  it('lists a user’s organizations with their role, and hides others’', async () => {
    const { useCases, organizationId } = await world();

    await expect(useCases.listOrganizations.execute(ada)).resolves.toMatchObject([
      { id: organizationId, role: 'owner' },
    ]);
    await expect(useCases.listOrganizations.execute(eve)).resolves.toEqual([]);
    await expect(useCases.getOrganization.execute(eve, organizationId)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });

  it('lets owners and admins rename it and set its country, and nobody else', async () => {
    const { useCases, organizationId } = await world();
    const update = useCases.updateOrganization;

    const renamed = await update.execute(ada, organizationId, {
      name: ' Analytical Engines ',
      countryCode: 'GB',
    });
    const cleared = await update.execute(ada, organizationId, { countryCode: null });

    expect(renamed).toMatchObject({ ok: true, value: { name: 'Analytical Engines' } });
    expect(cleared).toMatchObject({ ok: true, value: { countryCode: null, role: 'owner' } });
    await expect(update.execute(bob, organizationId, { name: 'Mine' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    await expect(update.execute(eve, organizationId, { name: 'Mine' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    await expect(
      update.execute(ada, organizationId, { countryCode: 'EU', name: '  ' }),
    ).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'validation_error',
        issues: [{ path: 'name' }, { path: 'countryCode', code: 'unknown_country' }],
      },
    });
  });
});

describe('creating a store (TEN-002, DOM-001)', () => {
  it('registers a trial store with its free address, provisions it and announces it', async () => {
    const { bed, useCases, organizationId } = await world();

    const result = await useCases.createStore.execute(ada, organizationId, storeInput);

    if (!result.ok) throw new Error(result.error.message);
    const store = result.value;
    expect(store).toMatchObject({
      organizationId,
      handle: 'northwind',
      name: 'Northwind Lamps',
      status: 'trial',
      countryCode: 'DE',
      currencyCode: 'EUR',
      timezone: 'Europe/Berlin',
      defaultLocale: 'de',
      primaryDomain: 'northwind.stores.test',
      provisionedAt: bed.clock.now(),
      launchedAt: null,
    });
    expect(bed.steps.map((step) => step.ran)).toEqual([[store.id], [store.id]]);
    expect(bed.store.events.map((event) => event.type)).toEqual(['store.created']);
  });

  it('takes the handle without case or surrounding spaces', async () => {
    const { useCases, organizationId } = await world();

    const result = await useCases.createStore.execute(ada, organizationId, {
      ...storeInput,
      handle: '  NorthWind ',
    });

    expect(result).toMatchObject({ ok: true, value: { handle: 'northwind' } });
  });

  it('refuses a taken handle with a conflict, whatever its case', async () => {
    const { useCases, organizationId } = await world();
    await useCases.createStore.execute(ada, organizationId, storeInput);

    const again = await useCases.createStore.execute(ada, organizationId, {
      ...storeInput,
      handle: 'NORTHWIND',
    });

    expect(again).toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { field: 'handle' } },
    });
  });

  it('lists every invalid field at once, the handle among them', async () => {
    const { bed, useCases, organizationId } = await world();

    const result = await useCases.createStore.execute(ada, organizationId, {
      ...storeInput,
      handle: 'admin',
      currencyCode: 'ABC',
    });

    expect(result).toMatchObject({
      ok: false,
      error: {
        code: 'validation_error',
        issues: [
          { path: 'handle', code: 'reserved' },
          { path: 'currencyCode', code: 'unknown_currency' },
        ],
      },
    });
    expect(bed.store.stores.size).toBe(0);
  });

  it('is for owners and admins of the organization', async () => {
    const { useCases, organizationId } = await world();

    await expect(
      useCases.createStore.execute(bob, organizationId, storeInput),
    ).resolves.toMatchObject({ ok: false, error: { code: 'forbidden' } });
    await expect(
      useCases.createStore.execute(eve, organizationId, storeInput),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});

describe('provisioning (P1.2.4)', () => {
  it('can run again after a failed step, and announces the store once', async () => {
    const { bed, useCases, organizationId } = await world();
    const [settings, counters] = bed.steps;
    counters.failing = true;

    await expect(useCases.createStore.execute(ada, organizationId, storeInput)).rejects.toThrow(
      'counters failed',
    );
    const [store] = bed.store.stores.values();
    if (store === undefined) throw new Error('no store');
    expect(store.provisionedAt).toBeNull();
    expect(bed.store.events).toEqual([]);

    counters.failing = false;
    await useCases.provisionStore.execute(store.id);
    await useCases.provisionStore.execute(store.id);

    expect(settings.ran).toEqual([store.id, store.id, store.id]);
    expect(counters.ran).toEqual([store.id, store.id]);
    expect(bed.store.stores.get(store.id)?.provisionedAt).toEqual(bed.clock.now());
    expect(bed.store.events.map((event) => event.type)).toEqual(['store.created']);
  });
});

describe('reading and updating stores (TEN-003)', () => {
  it('lists the stores of the user’s organizations with their address', async () => {
    const { bed, useCases, organizationId } = await world();
    await useCases.createStore.execute(ada, organizationId, storeInput);
    bed.clock.advance(1_000);
    await useCases.createStore.execute(ada, organizationId, { ...storeInput, handle: 'second' });

    const mine = await useCases.listStores.execute(bob);
    const theirs = await useCases.listStores.execute(eve);

    expect(mine.map((store) => store.primaryDomain)).toEqual([
      'northwind.stores.test',
      'second.stores.test',
    ]);
    expect(theirs).toEqual([]);
  });

  it('shows a store with its address', async () => {
    const { useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');

    await expect(useCases.getStore.execute(created.value.id)).resolves.toMatchObject({
      ok: true,
      value: { handle: 'northwind', primaryDomain: 'northwind.stores.test' },
    });
    await expect(useCases.getStore.execute(eve)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });

  it('lets owners and admins change the name, time zone and language', async () => {
    const { useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');
    const update = useCases.updateStore;
    const storeId = created.value.id;

    const changed = await update.execute(
      { storeId, organizationRole: 'owner' },
      { name: 'Northwind', timezone: 'Europe/Vienna' },
    );

    expect(changed).toMatchObject({
      ok: true,
      value: { name: 'Northwind', timezone: 'Europe/Vienna', defaultLocale: 'de' },
    });
    await expect(
      update.execute({ storeId, organizationRole: 'admin' }, { timezone: 'Nowhere/Else' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'validation_error' } });
    for (const organizationRole of ['member', null] as const) {
      await expect(
        update.execute({ storeId, organizationRole }, { name: 'x' }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'forbidden' } });
    }
  });
});

describe('access to a store (P1.3.1)', () => {
  it('admits members of its organization with their role, and members of the store', async () => {
    const { bed, useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');
    const storeId = created.value.id;
    const roleId = '0190f8a4-3b2c-7d6e-8f00-0000000000f1' as Uuid;
    bed.store.storeMembers.push({ storeId, userId: eve, roleId });

    await expect(useCases.resolveStoreAccess.execute(ada, storeId)).resolves.toEqual({
      storeId,
      organizationRole: 'owner',
      storeRoleId: null,
    });
    await expect(useCases.resolveStoreAccess.execute(bob, storeId)).resolves.toEqual({
      storeId,
      organizationRole: 'member',
      storeRoleId: null,
    });
    await expect(useCases.resolveStoreAccess.execute(eve, storeId)).resolves.toEqual({
      storeId,
      organizationRole: null,
      storeRoleId: roleId,
    });
  });

  it('admits nobody else, and nobody to a store that does not exist', async () => {
    const { bed, useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');
    const unknown = '0190f8a4-3b2c-7d6e-8f00-0000000000ff' as Uuid;
    bed.store.storeMembers.push({ storeId: unknown, userId: eve, roleId: unknown });

    await expect(useCases.resolveStoreAccess.execute(eve, created.value.id)).resolves.toBeNull();
    await expect(useCases.resolveStoreAccess.execute(ada, unknown)).resolves.toBeNull();
    await expect(useCases.resolveStoreAccess.execute(eve, unknown)).resolves.toBeNull();
  });
});

describe('store lifecycle (P1.2.5)', () => {
  it('moves a store along an allowed transition and announces it', async () => {
    const { bed, useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');
    bed.clock.advance(60_000);

    const result = await useCases.changeStoreStatus.execute(created.value.id, 'active');

    expect(result).toMatchObject({
      ok: true,
      value: { status: 'active', statusChangedAt: bed.clock.now() },
    });
    expect(bed.store.events.at(-1)).toMatchObject({
      type: 'store.status_changed',
      from: 'trial',
      store: { status: 'active' },
    });
  });

  it('refuses a transition the lifecycle does not allow, and an unknown store', async () => {
    const { useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');
    await useCases.changeStoreStatus.execute(created.value.id, 'suspended');

    await expect(
      useCases.changeStoreStatus.execute(created.value.id, 'past_due'),
    ).resolves.toMatchObject({ ok: false, error: { code: 'conflict' } });
    await expect(useCases.changeStoreStatus.execute(eve, 'active')).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });
});
