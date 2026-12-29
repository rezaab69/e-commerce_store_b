import { DEVELOPMENT_STORES_MAX } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { inertTransaction } from '../../../test-support/inert-transaction.ts';
import { tenancyTestbed } from '../test-support/testbed.ts';
import { ReopenStore } from './closing.ts';
import { Partners } from './partners.ts';
import { createTenancyUseCases } from './use-cases.ts';

const ada = '0190f8a4-3b2c-7d6e-8f00-00000000000a' as Uuid;
const bob = '0190f8a4-3b2c-7d6e-8f00-00000000000b' as Uuid;
const eve = '0190f8a4-3b2c-7d6e-8f00-00000000000e' as Uuid;

const profile = {
  name: 'Example Ltd',
  contactEmail: 'apps@example.com',
  websiteUrl: 'https://example.com',
};

async function start() {
  const bed = tenancyTestbed();
  const useCases = createTenancyUseCases(bed.deps);
  const now = bed.clock.now();
  await useCases.createAccountOrganization.execute(inertTransaction(), {
    userId: ada,
    email: 'ada@example.com',
    name: 'Ada Lovelace',
    now,
  });
  const [organization] = bed.store.organizations.values();
  if (organization === undefined) throw new Error('no organization');
  const organizationId = organization.id;
  bed.store.members.push({ organizationId, userId: bob, role: 'member', joinedAt: now });
  const partners = new Partners({ clock: bed.clock, store: bed.store });
  const becomePartner = () =>
    partners.update({ userId: ada, emailVerified: true }, organizationId, profile);
  const createStore = (handle: string, isDevelopment = true) =>
    useCases.createStore.execute(ada, organizationId, {
      name: 'Workshop',
      handle,
      countryCode: 'DE',
      currencyCode: 'EUR',
      timezone: 'Europe/Berlin',
      defaultLocale: 'de',
      isDevelopment,
    });
  return { bed, partners, organizationId, becomePartner, createStore };
}

describe('partner profiles (ADR-027)', () => {
  it('are written by owners and admins with a verified address, and audited', async () => {
    const { bed, becomePartner, organizationId, partners } = await start();
    const by = (userId: Uuid, emailVerified = true) =>
      partners.update({ userId, emailVerified }, organizationId, profile);

    expect(await by(ada, false)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await by(bob)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await by(eve)).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await partners.get(ada, organizationId)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect(bed.store.audited).toEqual([]);

    expect(await becomePartner()).toMatchObject({ ok: true, value: profile });
    expect(await partners.get(ada, organizationId)).toMatchObject({ ok: true, value: profile });
    expect((await partners.get(bob, organizationId)).ok).toBe(false);
    expect(bed.store.audited).toMatchObject([
      { action: 'partner.updated', organizationId, summary: { name: 'Example Ltd' } },
    ]);
  });

  it('are the name merchants see, or else the organization’s own', async () => {
    const { becomePartner, organizationId, partners } = await start();

    expect((await partners.developers([organizationId, eve])).get(organizationId)).toEqual({
      name: 'Ada Lovelace',
      websiteUrl: null,
      isPartner: false,
    });
    await becomePartner();
    const developers = await partners.developers([organizationId, eve]);
    expect(developers.get(organizationId)).toEqual({
      name: 'Example Ltd',
      websiteUrl: 'https://example.com',
      isPartner: true,
    });
    expect(developers.size).toBe(1);
  });
});

describe('development stores (ADR-027)', () => {
  it('are for partners', async () => {
    const { becomePartner, createStore } = await start();

    expect(await createStore('workshop')).toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { reason: 'not_a_partner' } },
    });
    await becomePartner();
    expect(await createStore('workshop')).toMatchObject({
      ok: true,
      value: { isDevelopment: true },
    });
  });

  it('have a number of their own, beside the stores of the plan', async () => {
    const { bed, becomePartner, createStore } = await start();
    await becomePartner();
    for (let made = 0; made < DEVELOPMENT_STORES_MAX; made += 1) {
      expect((await createStore(`workshop-${String(made)}`)).ok).toBe(true);
    }
    const [first] = bed.store.stores.values();
    if (first === undefined) throw new Error('no store');

    expect(await createStore('one-more')).toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'development_stores' } },
    });
    expect((await createStore('a-real-one', false)).ok).toBe(true);

    const reopen = new ReopenStore({
      clock: bed.clock,
      store: bed.store,
      entitlements: { organizationStoreLimit: () => Promise.resolve(0) },
      subscriptions: {
        statusOf: () => Promise.resolve('trialing'),
        stop: () => Promise.resolve({ ok: true, value: undefined }),
      },
    });
    bed.store.stores.set(first.id, { ...first, status: 'closed', closedAt: bed.clock.now() });
    expect((await createStore('in-its-place')).ok).toBe(true);
    expect(await reopen.execute(first.id)).toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'development_stores' } },
    });
  });
});
