import { PERMISSIONS, ROLE_DEFINITIONS } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { tenancyTestbed, type TenancyTestbed } from '../test-support/testbed.ts';
import { createTenancyUseCases, type TenancyUseCases } from './use-cases.ts';
import { inertTransaction } from '../../../test-support/inert-transaction.ts';

const ada = '0190f8a4-3b2c-7d6e-8f00-00000000000a' as Uuid;
const bob = '0190f8a4-3b2c-7d6e-8f00-00000000000b' as Uuid;
const eve = '0190f8a4-3b2c-7d6e-8f00-00000000000e' as Uuid;
const transaction = inertTransaction();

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
  bed.store.members.push({
    organizationId: organization.id,
    userId: bob,
    role: 'member',
    joinedAt: bed.clock.now(),
  });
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
    expect(bed.store.members[0]).toEqual({
      organizationId,
      userId: ada,
      role: 'owner',
      joinedAt: bed.clock.now(),
    });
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

  it('asks its owner for the agreement about its data, and keeps who accepted (DAT-003)', async () => {
    const { bed, useCases, organizationId } = await world();
    const from = { ip: '192.0.2.1', userAgent: 'Test' };
    const { agreements } = await useCases.getMe.execute(ada);
    expect(agreements.map(({ document }) => document)).toEqual(['terms', 'privacy', 'dpa']);

    const accept = useCases.acceptAgreements;
    await expect(accept.execute(bob, agreements, from)).resolves.toMatchObject({
      error: { code: 'not_found' },
    });
    await expect(accept.execute(ada, agreements, from)).resolves.toMatchObject({ ok: true });
    await expect(accept.execute(ada, agreements, from)).resolves.toMatchObject({ ok: true });

    expect((await useCases.getMe.execute(ada)).agreements).toEqual([]);
    expect(bed.store.accepted).toHaveLength(3);
    const audited = bed.store.audited.filter(({ action }) => action === 'agreement.accepted');
    expect(audited.map((entry) => entry.organizationId)).toEqual([null, null, organizationId]);
  });

  it('lets owners and admins rename it and set its country, and nobody else', async () => {
    const { bed, useCases, organizationId } = await world();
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
    // Audited in the transaction of each change, and only of a change made (security §12).
    expect(bed.store.audited).toEqual([
      {
        action: 'organization.updated',
        userId: ada,
        organizationId,
        storeId: null,
        resourceId: organizationId,
        summary: { fields: ['countryCode', 'name'] },
        occurredAt: bed.clock.now(),
      },
      expect.objectContaining({ summary: { fields: ['countryCode'] } }),
    ]);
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
    expect(bed.store.trials).toEqual([store.id]);
    expect(bed.store.events.map((event) => event.type)).toEqual(['store.created']);
    expect(bed.store.audited.filter(({ action }) => action === 'store.created')).toEqual([
      {
        action: 'store.created',
        userId: ada,
        organizationId,
        storeId: store.id,
        resourceId: store.id,
        summary: { handle: 'northwind' },
        occurredAt: bed.clock.now(),
      },
    ]);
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

describe('the plan limit on stores (TEN-003, P1-WP7)', () => {
  it('lets an organization reach its stores.max, and refuses one more, naming the entitlement', async () => {
    const { bed, useCases, organizationId } = await world();
    bed.plan.storesMax = 2;

    const first = await useCases.createStore.execute(ada, organizationId, storeInput);
    const second = await useCases.createStore.execute(ada, organizationId, {
      ...storeInput,
      handle: 'southwind',
    });
    const third = await useCases.createStore.execute(ada, organizationId, {
      ...storeInput,
      handle: 'eastwind',
    });

    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(third).toMatchObject({
      ok: false,
      error: { code: 'plan_limit_exceeded', meta: { entitlement: 'stores.max', limit: 2 } },
    });
    expect(bed.store.stores.size).toBe(2);
  });

  it('does not count closed stores, and has no bound when unlimited', async () => {
    const { bed, useCases, organizationId } = await world();
    bed.plan.storesMax = 1;
    const first = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!first.ok) throw new Error(first.error.message);
    await useCases.changeStoreStatus.execute(first.value.id, 'closed');

    const second = await useCases.createStore.execute(ada, organizationId, {
      ...storeInput,
      handle: 'southwind',
    });
    bed.plan.storesMax = null;
    const third = await useCases.createStore.execute(ada, organizationId, {
      ...storeInput,
      handle: 'eastwind',
    });

    expect([second.ok, third.ok]).toEqual([true, true]);
  });

  it('answers a stranger 404 and a plain member 403 before the limit', async () => {
    const { bed, useCases, organizationId } = await world();
    bed.plan.storesMax = 0;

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
  it('lists the stores the user can open with their address, oldest first', async () => {
    const { bed, useCases, organizationId } = await world();
    await useCases.createStore.execute(ada, organizationId, storeInput);
    bed.clock.advance(1_000);
    await useCases.createStore.execute(ada, organizationId, { ...storeInput, handle: 'second' });

    const mine = await useCases.listStores.execute(ada);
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

  // Who may change a store is the `store:manage` permission, which the tenant interceptor checks
  // (P1.4.2): see 'access to a store' below and the role × endpoint matrix.
  it('changes the name, time zone and language, and refuses an invalid change', async () => {
    const { bed, useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');
    const update = useCases.updateStore;
    const storeId = created.value.id;
    bed.settings.open(storeId);

    const changed = await update.execute(storeId, { name: 'Northwind', timezone: 'Europe/Vienna' });

    expect(changed).toMatchObject({
      ok: true,
      value: { name: 'Northwind', timezone: 'Europe/Vienna', defaultLocale: 'de' },
    });
    // The name and time zone are general settings too: their version moves (TEN-005).
    expect(bed.settings.rows.get(storeId)?.version).toBe(2);
    await update.execute(storeId, { defaultLocale: 'en' });
    expect(bed.settings.rows.get(storeId)?.version).toBe(2);
    await expect(update.execute(storeId, { timezone: 'Nowhere/Else' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'validation_error' },
    });
    await expect(update.execute(eve, { name: 'x' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });

  it('announces store.updated for each change shoppers see (P3-WP9)', async () => {
    const { bed, useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');
    const storeId = created.value.id;
    bed.settings.open(storeId);
    const updates = () => bed.store.events.filter((event) => event.type === 'store.updated');

    await useCases.updateStore.execute(storeId, { name: 'Northwind' });
    await useCases.updateStore.execute(storeId, { defaultLocale: 'en' });
    await useCases.updateStore.execute(storeId, {});
    await useCases.updateStore.execute(storeId, { timezone: 'Nowhere/Else' });

    expect(updates().map(({ store }) => [store.name, store.defaultLocale])).toEqual([
      ['Northwind', 'de'],
      ['Northwind', 'en'],
    ]);
  });

  it('makes its creator its first owner (P1-WP4)', async () => {
    const { bed, useCases, organizationId } = await world();

    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');

    expect(bed.store.storeMembers).toEqual([
      {
        storeId: created.value.id,
        userId: ada,
        roleId: bed.store.role('owner').id,
        joinedAt: bed.clock.now(),
      },
    ]);
  });
});

describe('access to a store (P1.3.1, P1-WP4)', () => {
  it('admits the organization’s owners and admins, and members of the store, with their permissions', async () => {
    const { bed, useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');
    const storeId = created.value.id;
    const analyst = bed.store.role('analyst');
    bed.store.storeMembers.push({
      storeId,
      userId: eve,
      roleId: analyst.id,
      joinedAt: bed.clock.now(),
    });
    bed.store.members.push({
      organizationId,
      userId: eve,
      role: 'admin',
      joinedAt: bed.clock.now(),
    });
    const carol = '0190f8a4-3b2c-7d6e-8f00-00000000000c' as Uuid;
    bed.store.storeMembers.push({
      storeId,
      userId: carol,
      roleId: analyst.id,
      joinedAt: bed.clock.now(),
    });

    await expect(useCases.resolveStoreAccess.execute(ada, storeId)).resolves.toEqual({
      storeId,
      organizationRole: 'owner',
      storeRoleId: bed.store.role('owner').id,
      status: 'trial',
      mfaRequired: false,
      permissions: new Set(PERMISSIONS),
    });
    // An admin of the organization who is also an analyst of the store: the union is the Admin's.
    await expect(useCases.resolveStoreAccess.execute(eve, storeId)).resolves.toEqual({
      storeId,
      organizationRole: 'admin',
      storeRoleId: analyst.id,
      status: 'trial',
      mfaRequired: false,
      permissions: new Set(ROLE_DEFINITIONS.admin.permissions),
    });
    await expect(useCases.resolveStoreAccess.execute(carol, storeId)).resolves.toEqual({
      storeId,
      organizationRole: null,
      storeRoleId: analyst.id,
      status: 'trial',
      mfaRequired: false,
      permissions: new Set(ROLE_DEFINITIONS.analyst.permissions),
    });
  });

  it('admits nobody else: not a plain member of the organization, nor anyone to an unknown store', async () => {
    const { bed, useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');
    const unknown = '0190f8a4-3b2c-7d6e-8f00-0000000000ff' as Uuid;
    bed.store.storeMembers.push({
      storeId: unknown,
      userId: eve,
      roleId: bed.store.role('admin').id,
      joinedAt: bed.clock.now(),
    });

    await expect(useCases.resolveStoreAccess.execute(bob, created.value.id)).resolves.toBeNull();
    await expect(useCases.resolveStoreAccess.execute(eve, created.value.id)).resolves.toBeNull();
    await expect(useCases.resolveStoreAccess.execute(ada, unknown)).resolves.toBeNull();
    await expect(useCases.resolveStoreAccess.execute(eve, unknown)).resolves.toBeNull();
  });

  it('lists only the stores a user enters', async () => {
    const { bed, useCases, organizationId } = await world();
    const created = await useCases.createStore.execute(ada, organizationId, storeInput);
    if (!created.ok) throw new Error('not created');

    await expect(useCases.listStores.execute(bob)).resolves.toEqual([]);
    bed.store.storeMembers.push({
      storeId: created.value.id,
      userId: bob,
      roleId: bed.store.role('designer').id,
      joinedAt: bed.clock.now(),
    });
    await expect(useCases.listStores.execute(bob)).resolves.toMatchObject([
      { id: created.value.id },
    ]);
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
