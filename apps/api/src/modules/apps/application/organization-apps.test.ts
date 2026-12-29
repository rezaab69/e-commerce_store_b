import { APPS_MAX } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import {
  appsBed,
  DEFINITION,
  MANAGER,
  ORGANIZATION,
  OTHER_ORGANIZATION,
  OTHER_STORE,
  OWNER,
  STORE,
} from '../test-support/apps-testbed.ts';

const STRANGER = { userId: OWNER, organizationId: OTHER_ORGANIZATION };

describe('OrganizationApps (ADR-027)', () => {
  it('registers a custom app for a store of the organization, and shows its secret once', async () => {
    const { apps, records, register } = appsBed();
    const { app, clientSecret } = await register();

    expect(app).toMatchObject({ kind: 'custom', storeId: STORE, organizationId: ORGANIZATION });
    expect(clientSecret).toMatch(/^sbs_/);
    expect(app.secretHint).toBe(clientSecret.slice(-4));
    expect(await apps.list(ORGANIZATION)).toEqual([app]);
    expect(records.audit).toMatchObject([
      { action: 'app.created', appId: app.id, summary: { name: 'Loyalty' } },
    ]);
  });

  it('refuses a store of another organization', async () => {
    const created = await appsBed().apps.create(MANAGER, { ...DEFINITION, storeId: OTHER_STORE });

    expect(created).toMatchObject({ ok: false, error: { code: 'validation_error' } });
  });

  it('leaves apps for many stores to partners', async () => {
    const { apps, partners } = appsBed();
    const wanted = { ...DEFINITION, storeId: null };

    expect(await apps.create(MANAGER, wanted)).toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { reason: 'not_a_partner' } },
    });
    partners.add(ORGANIZATION);
    expect(await apps.create(MANAGER, wanted)).toMatchObject({
      ok: true,
      value: { app: { kind: 'partner', storeId: null } },
    });
  });

  it('refuses topics whose data the app does not ask for', async () => {
    const { apps, register } = appsBed();
    const events = { url: 'https://loyalty.example.com/events', topics: ['customer.created'] };
    const { app } = await register();

    for (const refused of [
      await apps.create(MANAGER, { ...DEFINITION, events, storeId: STORE }),
      await apps.update(MANAGER, app.id, { events }),
    ]) {
      expect(refused).toMatchObject({ ok: false, error: { code: 'validation_error' } });
    }
  });

  it('drops topics with the permission they needed', async () => {
    const { apps, register } = appsBed();
    const { app } = await register();

    expect(await apps.update(MANAGER, app.id, { permissions: ['products:read'] })).toMatchObject({
      ok: true,
      value: { permissions: ['products:read'], events: { topics: [] }, name: 'Loyalty' },
    });
  });

  it('keeps the apps of an organization from another', async () => {
    const { apps, register } = appsBed();
    const { app } = await register();

    for (const refused of [
      await apps.update(STRANGER, app.id, { name: 'Mine' }),
      await apps.rotateSecret(STRANGER, app.id, 0),
      await apps.delete(STRANGER, app.id),
    ]) {
      expect(refused).toMatchObject({ ok: false, error: { code: 'not_found' } });
    }
    expect(await apps.list(OTHER_ORGANIZATION)).toEqual([]);
  });

  it('keeps the secret before a rotation as long as it is asked to', async () => {
    const { apps, clock, grants, register } = appsBed();
    const { app, clientSecret } = await register();
    const rotated = await apps.rotateSecret(MANAGER, app.id, 2);
    if (!rotated.ok) throw new Error('Not rotated');
    const works = async (secret: string) => (await grants.client(app.id, secret)).ok;

    expect(await works(clientSecret)).toBe(true);
    expect(await works(rotated.value.clientSecret)).toBe(true);
    clock.advance(2 * 3_600_000);
    expect(await works(clientSecret)).toBe(false);
    expect(await works(rotated.value.clientSecret)).toBe(true);

    await apps.rotateSecret(MANAGER, app.id, 0);
    expect(await works(rotated.value.clientSecret)).toBe(false);
  });

  it('counts the apps of an organization', async () => {
    const { apps, register } = appsBed();
    for (let made = 0; made < APPS_MAX; made += 1) await register();

    expect(await apps.create(MANAGER, { ...DEFINITION, storeId: STORE })).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  });
});
