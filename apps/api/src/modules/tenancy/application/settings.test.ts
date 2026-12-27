import { LAUNCH_CHECKS } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { tenancyTestbed, type TenancyTestbed } from '../test-support/testbed.ts';
import { LaunchStore } from './launch.ts';
import { LaunchChecks } from './launch-checks.ts';
import { StoreSender } from './notification-settings.ts';
import { StorefrontDoor } from './storefront-settings.ts';
import { createTenancyUseCases, type TenancyUseCases } from './use-cases.ts';
import { inertTransaction } from '../../../test-support/inert-transaction.ts';

const ada = '0190f8a4-3b2c-7d6e-8f00-00000000000a' as Uuid;
const nowhere = '0190f8a4-3b2c-7d6e-8f00-0000000000ff' as Uuid;

interface World {
  readonly bed: TenancyTestbed;
  readonly useCases: TenancyUseCases;
  readonly storeId: Uuid;
}

/** Ada owns Northwind Lamps, whose unit of work is open as in a store request. */
async function world(): Promise<World> {
  const bed = tenancyTestbed();
  const useCases = createTenancyUseCases(bed.deps);
  await useCases.createAccountOrganization.execute(inertTransaction(), {
    userId: ada,
    email: 'ada@example.com',
    name: 'Ada Lovelace',
    now: bed.clock.now(),
  });
  const [organization] = bed.store.organizations.values();
  if (organization === undefined) throw new Error('no organization');
  const created = await useCases.createStore.execute(ada, organization.id, {
    name: 'Northwind Lamps',
    handle: 'northwind',
    countryCode: 'DE',
    currencyCode: 'EUR',
    timezone: 'Europe/Berlin',
    defaultLocale: 'de',
  });
  if (!created.ok) throw new Error('not created');
  bed.settings.open(created.value.id);
  return { bed, useCases, storeId: created.value.id };
}

describe('the general settings (TEN-005)', () => {
  it('join the store’s name and time zone with its settings row', async () => {
    const { useCases, storeId } = await world();

    await expect(useCases.getGeneralSettings.execute(storeId)).resolves.toEqual({
      ok: true,
      value: {
        name: 'Northwind Lamps',
        timezone: 'Europe/Berlin',
        contactEmail: '',
        legalName: '',
        address: { line1: '', line2: '', city: '', region: '', postalCode: '' },
        unitSystem: 'metric',
        weightUnit: 'kg',
        orderNumberPrefix: '#',
        orderNumberSuffix: '',
        version: 1,
      },
    });
  });

  it('change both rows together and raise the version', async () => {
    const { bed, useCases, storeId } = await world();

    const updated = await useCases.updateGeneralSettings.execute(storeId, 1, {
      name: '  Northwind  ',
      timezone: 'Europe/Vienna',
      contactEmail: 'hello@northwind.example',
      legalName: 'Northwind GmbH',
      unitSystem: 'imperial',
      weightUnit: 'lb',
      orderNumberPrefix: 'NW-',
    });

    expect(updated).toMatchObject({
      ok: true,
      value: {
        kind: 'updated',
        settings: {
          name: 'Northwind',
          timezone: 'Europe/Vienna',
          contactEmail: 'hello@northwind.example',
          legalName: 'Northwind GmbH',
          unitSystem: 'imperial',
          weightUnit: 'lb',
          orderNumberPrefix: 'NW-',
          orderNumberSuffix: '',
          version: 2,
        },
      },
    });
    expect(bed.store.stores.get(storeId)).toMatchObject({
      name: 'Northwind',
      timezone: 'Europe/Vienna',
    });
    // Shoppers see the name and zone: the storefront's cache drops the store's pages (P3-WP9).
    expect(bed.store.events.at(-1)).toMatchObject({
      type: 'store.updated',
      store: { id: storeId, name: 'Northwind', timezone: 'Europe/Vienna' },
    });
  });

  it('leave the store row alone when only settings change', async () => {
    const { bed, useCases, storeId } = await world();
    const before = bed.store.stores.get(storeId);

    await useCases.updateGeneralSettings.execute(storeId, 1, { legalName: 'Northwind GmbH' });

    expect(bed.store.stores.get(storeId)).toBe(before);
    expect(bed.settings.rows.get(storeId)).toMatchObject({ legalName: 'Northwind GmbH' });
    expect(bed.store.events.map((event) => event.type)).not.toContain('store.updated');
  });

  it('answer a stale version with the current settings, changing nothing', async () => {
    const { bed, useCases, storeId } = await world();
    await useCases.updateGeneralSettings.execute(storeId, 1, { legalName: 'Northwind GmbH' });

    const stale = await useCases.updateGeneralSettings.execute(storeId, 1, {
      name: 'Southwind',
      legalName: 'Southwind AG',
    });

    expect(stale).toMatchObject({
      ok: true,
      value: { kind: 'conflict', current: { legalName: 'Northwind GmbH', version: 2 } },
    });
    expect(bed.store.stores.get(storeId)?.name).toBe('Northwind Lamps');
  });

  it('answer a write that lost a race with the settings as they are now', async () => {
    const { bed, storeId } = await world();
    const repository = bed.settings.repository();
    // Another request writes between this one's read and its write.
    const raced = {
      ...repository,
      readGeneral: async () => {
        const read = await repository.readGeneral();
        await repository.touch(bed.clock.now());
        return read;
      },
    };
    const racing = createTenancyUseCases({ ...bed.deps, settings: () => raced });

    await expect(
      racing.updateGeneralSettings.execute(storeId, 1, { legalName: 'Northwind GmbH' }),
    ).resolves.toMatchObject({ ok: true, value: { kind: 'conflict' } });
    expect(bed.settings.rows.get(storeId)).toMatchObject({ legalName: '' });
  });

  it('refuse a weight unit of the other system, and an unknown time zone', async () => {
    const { useCases, storeId } = await world();

    const refused = await useCases.updateGeneralSettings.execute(storeId, 1, {
      unitSystem: 'imperial',
      timezone: 'Nowhere/Else',
    });

    expect(refused).toMatchObject({
      ok: false,
      error: {
        code: 'validation_error',
        issues: [
          { path: 'timezone', code: 'unknown_time_zone' },
          { path: 'weightUnit', code: 'weight_unit_mismatch' },
        ],
      },
    });
  });

  it('answer not found for a store that vanished', async () => {
    const { useCases } = await world();

    await expect(useCases.getGeneralSettings.execute(nowhere)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    await expect(
      useCases.updateGeneralSettings.execute(nowhere, 1, { legalName: 'x' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});

describe('customer accounts (IDN-013)', () => {
  it('are on until turned off, which the storefront is told once', async () => {
    const { bed, useCases, storeId } = await world();
    const updates = () => bed.store.events.filter(({ type }) => type === 'store.updated').length;

    await expect(useCases.getCustomerAccounts.execute()).resolves.toEqual({
      enabled: true,
      version: 1,
    });
    await expect(
      useCases.updateCustomerAccounts.execute(storeId, 1, { enabled: false }),
    ).resolves.toEqual({
      ok: true,
      value: { kind: 'updated', settings: { enabled: false, version: 2 } },
    });
    expect(updates()).toBe(1);
    await useCases.updateCustomerAccounts.execute(storeId, 2, {});
    expect(updates()).toBe(1);
  });

  it('share the version of the other settings', async () => {
    const { useCases, storeId } = await world();
    await useCases.updateGeneralSettings.execute(storeId, 1, { legalName: 'Northwind GmbH' });

    await expect(
      useCases.updateCustomerAccounts.execute(storeId, 1, { enabled: false }),
    ).resolves.toEqual({
      ok: true,
      value: { kind: 'conflict', current: { enabled: true, version: 2 } },
    });
    await expect(
      useCases.updateCustomerAccounts.execute(nowhere, 1, { enabled: false }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});

describe('the checkout settings (CHK-011)', () => {
  it('start with defaults; a change keeps the rest and reaches the storefront', async () => {
    const { bed, useCases, storeId } = await world();
    const initial = await useCases.getCheckoutSettings.execute();

    await expect(
      useCases.updateCheckoutSettings.execute(storeId, 1, { phone: 'required' }),
    ).resolves.toEqual({
      ok: true,
      value: { kind: 'updated', settings: { ...initial, phone: 'required', version: 2 } },
    });
    expect(bed.store.events.map(({ type }) => type)).toContain('store.updated');
    await expect(
      useCases.updateCheckoutSettings.execute(storeId, 1, { termsRequired: true }),
    ).resolves.toMatchObject({ ok: true, value: { kind: 'conflict', current: { version: 2 } } });
    await expect(useCases.updateCheckoutSettings.execute(nowhere, 1, {})).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });
});

describe('the settings of tracking and consent (SFR-011, SFR-012)', () => {
  it('start with nothing, change at the version read, and reach the storefront', async () => {
    const { bed, useCases, storeId } = await world();
    const update = (version: number, changes: object) =>
      useCases.updateTrackingSettings.execute(storeId, version, changes);
    await expect(useCases.getTrackingSettings.execute()).resolves.toEqual({
      consent: 'where_required',
      googleAnalyticsId: '',
      metaPixelId: '',
      tagManagerId: '',
      version: 1,
    });
    await expect(update(1, { googleAnalyticsId: 'G-ABC123' })).resolves.toMatchObject({
      ok: true,
      value: { kind: 'updated', settings: { consent: 'where_required', version: 2 } },
    });
    expect(bed.store.events.map(({ type }) => type)).toContain('store.updated');
    await expect(update(1, { consent: 'everywhere' })).resolves.toMatchObject({
      value: { kind: 'conflict', current: { googleAnalyticsId: 'G-ABC123' } },
    });
    await expect(useCases.updateTrackingSettings.execute(nowhere, 1, {})).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });
});

describe('the settings of notifications (NTF-001)', () => {
  it('name the sender, at the version read, and tell the contact address with it', async () => {
    const { bed, useCases } = await world();

    const look = { logoId: null, color: '', footer: '' };
    await expect(useCases.getNotificationSettings.execute()).resolves.toEqual({
      senderName: '',
      ...look,
      version: 1,
    });
    await expect(
      useCases.updateNotificationSettings.execute(1, { senderName: 'Northwind' }),
    ).resolves.toEqual({
      kind: 'updated',
      settings: { senderName: 'Northwind', ...look, version: 2 },
    });
    await expect(
      useCases.updateNotificationSettings.execute(1, { senderName: 'Too late' }),
    ).resolves.toMatchObject({ kind: 'conflict', current: { senderName: 'Northwind' } });
    await expect(new StoreSender(bed.deps).current()).resolves.toEqual({
      senderName: 'Northwind',
      ...look,
      contactEmail: '',
    });
  });

  it('keep the look of emails, and let go of a logo that is deleted (P6.6.2)', async () => {
    const { bed, useCases } = await world();
    const logoId = '0193a9c4-1a2b-7c3d-8e4f-0000000000f1' as Uuid;
    const look = { logoId, color: '#ffe08a', footer: 'Northwind Ltd\n1 Quay' };
    await useCases.updateNotificationSettings.execute(1, look);
    await useCases.updateNotificationSettings.execute(2, { senderName: 'Northwind' });
    const sender = new StoreSender(bed.deps);
    await expect(sender.current()).resolves.toMatchObject({ ...look, senderName: 'Northwind' });

    await sender.removeLogo();

    await expect(sender.current()).resolves.toMatchObject({ ...look, logoId: null });
  });
});

describe('the tax settings (TAX-001, TAX-002)', () => {
  it('start with taxes on top of prices and none on shipping; a change keeps the rest', async () => {
    const { useCases } = await world();
    const initial = { pricesIncludeTax: false, taxShipping: false, version: 1 };

    await expect(useCases.getTaxSettings.execute()).resolves.toEqual(initial);
    await useCases.updateTaxSettings.execute(1, { pricesIncludeTax: true });
    await useCases.updateTaxSettings.execute(2, { taxShipping: true });
    await expect(useCases.getTaxSettings.execute()).resolves.toEqual({
      pricesIncludeTax: true,
      taxShipping: true,
      version: 3,
    });
  });

  it('refuse a change of a version that has passed', async () => {
    const { useCases, storeId } = await world();
    await useCases.updateGeneralSettings.execute(storeId, 1, { legalName: 'Northwind GmbH' });

    await expect(useCases.updateTaxSettings.execute(1, { taxShipping: true })).resolves.toEqual({
      ok: true,
      value: {
        kind: 'conflict',
        current: { pricesIncludeTax: false, taxShipping: false, version: 2 },
      },
    });
  });

  it('tell the region of the store’s address', async () => {
    const { useCases, storeId } = await world();
    await expect(useCases.getTaxSettings.storeRegion()).resolves.toBe('');
    await useCases.updateGeneralSettings.execute(storeId, 1, {
      address: { line1: '', line2: '', city: '', region: 'Bavaria', postalCode: '' },
    });
    await expect(useCases.getTaxSettings.storeRegion()).resolves.toBe('Bavaria');
  });
});

describe('the preferences of the online store (TEN-007)', () => {
  it('describe the home page and ask for a password once there is one', async () => {
    const { bed, useCases, storeId } = await world();
    const update = (version: number, changes: object) =>
      useCases.updateStorefrontSettings.execute(storeId, version, changes);

    await expect(update(1, { isPasswordEnabled: true })).resolves.toMatchObject({
      ok: false,
      error: { code: 'validation_error', issues: [{ path: 'password', code: 'required' }] },
    });
    await expect(
      update(1, { isPasswordEnabled: true, password: 'open up', homeTitle: 'Lamps' }),
    ).resolves.toMatchObject({
      value: { kind: 'updated', settings: { homeTitle: 'Lamps', passwordHash: 'hash of open up' } },
    });
    expect(bed.store.events.map(({ type }) => type)).toContain('store.updated');
    // Turned off, the password is kept for the next time.
    await update(2, { isPasswordEnabled: false });
    await expect(update(3, { isPasswordEnabled: true })).resolves.toMatchObject({
      value: { kind: 'updated', settings: { isPasswordEnabled: true } },
    });
    await expect(update(1, { homeTitle: 'Late' })).resolves.toMatchObject({
      value: { kind: 'conflict', current: { version: 4 } },
    });
    await expect(useCases.updateStorefrontSettings.execute(nowhere, 1, {})).resolves.toMatchObject({
      error: { code: 'not_found' },
    });
    await expect(useCases.getStorefrontSettings.execute()).resolves.toMatchObject({ version: 4 });
  });

  it('give a visitor with the password a key that another password makes void', async () => {
    const { bed, useCases, storeId } = await world();
    const door = new StorefrontDoor({
      settings: bed.deps.settings,
      passwords: bed.deps.passwords,
      accessKeyOf: (id, hash) => `${id} ${hash}`,
    });
    await expect(door.current(storeId)).resolves.toEqual({
      home: { title: null, description: null },
      accessKey: null,
    });
    await expect(door.open(storeId, 'anything')).resolves.toBeNull();

    await useCases.updateStorefrontSettings.execute(storeId, 1, {
      isPasswordEnabled: true,
      password: 'open up',
      homeDescription: 'Handmade lamps.',
    });
    const key = await door.open(storeId, 'open up');
    await expect(door.current(storeId)).resolves.toEqual({
      home: { title: null, description: 'Handmade lamps.' },
      accessKey: key,
    });
    await expect(door.open(storeId, 'wrong')).resolves.toBeNull();
    await useCases.updateStorefrontSettings.execute(storeId, 2, { password: 'another' });
    expect((await door.current(storeId)).accessKey).not.toBe(key);
  });
});

describe('the launch (TEN-007, TEN-008)', () => {
  it('needs every check and a verified email, then opens the store once', async () => {
    const { bed, useCases, storeId } = await world();
    const account = { id: ada, email: 'ada@example.com', name: 'Ada', locale: 'en', active: true };
    bed.accounts.accounts.set(ada, { ...account, emailVerified: false });
    const passed = new Set(['products', 'payments', 'shipping']);
    const checks = new LaunchChecks();
    for (const check of LAUNCH_CHECKS) {
      checks.register(check, () => Promise.resolve(passed.has(check)));
    }
    const launch = new LaunchStore(bed.deps, checks);
    await useCases.updateStorefrontSettings.execute(storeId, 1, {
      isPasswordEnabled: true,
      password: 'open up',
    });

    await expect(launch.execute(storeId, ada)).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'conflict',
        issues: [
          { path: 'policies', code: 'not_ready' },
          { path: 'email', code: 'not_verified' },
        ],
      },
    });
    passed.add('policies');
    bed.accounts.accounts.set(ada, { ...account, emailVerified: true });
    const launched = await launch.execute(storeId, ada);
    expect(launched).toMatchObject({ ok: true, value: { id: storeId } });
    expect(launched.ok && launched.value.launchedAt).toBeInstanceOf(Date);
    await expect(useCases.getStorefrontSettings.execute()).resolves.toMatchObject({
      isPasswordEnabled: false,
    });
    // Again, whatever the checks say by now, nothing changes.
    passed.clear();
    const updates = bed.store.events.length;
    await expect(launch.execute(storeId, ada)).resolves.toEqual(launched);
    expect(bed.store.events).toHaveLength(updates);
    await expect(launch.execute(nowhere, ada)).resolves.toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

describe('the settings of invoices and reviews (ORD-006, CAT-011)', () => {
  it('change what a request names, and keep the rest', async () => {
    const { useCases } = await world();
    const { getInvoiceSettings, getReviewSettings } = useCases;
    expect(await getInvoiceSettings.execute()).toMatchObject({ numbering: 'order', version: 1 });

    expect(
      await useCases.updateInvoiceSettings.execute(1, { numbering: 'own', prefix: 'F-' }),
    ).toMatchObject({ value: { kind: 'updated', settings: { prefix: 'F-', version: 2 } } });
    await useCases.updateInvoiceSettings.execute(2, { taxId: '10102', footer: 'Thanks' });
    expect(await getInvoiceSettings.execute()).toEqual({
      numbering: 'own',
      prefix: 'F-',
      taxId: '10102',
      footer: 'Thanks',
      version: 3,
    });

    await useCases.updateReviewSettings.execute(3, { requestEmails: true, requestAfterDays: 7 });
    await useCases.updateReviewSettings.execute(4, { moderation: 'suspicious' });
    expect(await getReviewSettings.execute()).toEqual({
      requestEmails: true,
      requestAfterDays: 7,
      moderation: 'suspicious',
      version: 5,
    });
  });

  it('refuse a change of a version that is no longer theirs', async () => {
    const { useCases } = await world();
    await useCases.updateInvoiceSettings.execute(1, { prefix: 'F-' });

    expect(await useCases.updateInvoiceSettings.execute(1, { prefix: 'G-' })).toMatchObject({
      value: { kind: 'conflict', current: { prefix: 'F-', version: 2 } },
    });
    expect(await useCases.updateReviewSettings.execute(1, { requestAfterDays: 3 })).toMatchObject({
      value: { kind: 'conflict', current: { requestAfterDays: 14, version: 2 } },
    });
  });
});
