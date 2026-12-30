import { unwrap, type Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  type AppsBed,
  appsBed,
  LISTING,
  MANAGER,
  ORGANIZATION,
  OTHER_ORGANIZATION,
  OTHER_STORE,
  OWNER,
  STORE,
  userWith,
} from '../test-support/apps-testbed.ts';
import type { AppRecord } from './app-ports.ts';

let bed: AppsBed;
let app: AppRecord;

beforeEach(async () => {
  bed = appsBed();
  bed.partners.add(ORGANIZATION);
  ({ app } = await bed.register({ storeId: null }));
});

const reasonOf = (result: { readonly ok: boolean; readonly error?: unknown }): unknown =>
  (result.error as { meta?: { reason?: string } } | undefined)?.meta?.reason;
const statuses = () => bed.records.listings.map(({ status }) => status);
const everything = userWith('orders:read', 'products:read', 'customers:read', 'apps:manage');

describe('a listing sent for review', () => {
  it('keeps the text, and what the app asks for at that moment', async () => {
    const sent = unwrap(await bed.listings.submit(MANAGER, app.id, LISTING));

    expect(sent).toMatchObject({
      ...LISTING,
      appId: app.id,
      name: 'Loyalty',
      permissions: ['products:read', 'orders:read'],
      eventTopics: ['order.placed'],
      status: 'waiting',
    });
    expect(bed.records.audit.at(-1)).toMatchObject({
      action: 'app_listing.submitted',
      appId: app.id,
    });
    expect(await bed.listings.listOf(ORGANIZATION)).toEqual([sent]);
  });

  it('takes the place of one that waits, and leaves the listing alone', async () => {
    await bed.list(app);
    await bed.listings.submit(MANAGER, app.id, LISTING);
    await bed.listings.submit(MANAGER, app.id, { ...LISTING, tagline: 'Points for everyone' });

    expect(statuses()).toEqual(['accepted', 'replaced', 'waiting']);
  });

  it('is for apps of partners, and for their own', async () => {
    const custom = await bed.register({ storeId: STORE });
    expect(reasonOf(await bed.listings.submit(MANAGER, custom.app.id, LISTING))).toBe('custom_app');

    bed.partners.add(OTHER_ORGANIZATION);
    const stranger = { userId: OWNER, organizationId: OTHER_ORGANIZATION };
    expect(await bed.listings.submit(stranger, app.id, LISTING)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(await bed.listings.withdraw(stranger, app.id)).toMatchObject({
      error: { code: 'not_found' },
    });

    bed.partners.clear();
    expect(reasonOf(await bed.listings.submit(MANAGER, app.id, LISTING))).toBe('not_a_partner');
  });

  it('is taken back with the listing, by the partner or with the app', async () => {
    await bed.list(app);
    await bed.listings.submit(MANAGER, app.id, LISTING);
    expect(await bed.listings.withdraw(MANAGER, app.id)).toMatchObject({ ok: true });
    expect(statuses()).toEqual(['withdrawn', 'withdrawn']);
    expect(await bed.listings.withdraw(MANAGER, app.id)).toMatchObject({
      error: { code: 'not_found' },
    });

    await bed.list(app);
    await bed.apps.delete(MANAGER, app.id);
    expect(statuses()).toEqual(['withdrawn', 'withdrawn', 'withdrawn']);
  });
});

describe('the marketplace', () => {
  it('shows a store what was accepted, and nothing that waits', async () => {
    await bed.listings.submit(MANAGER, app.id, LISTING);
    const search = { query: null, category: null, after: null, limit: 10 };
    expect(await bed.listings.search(search)).toEqual([]);
    expect(await bed.listings.detail(OTHER_STORE, app.id)).toMatchObject({
      error: { code: 'not_found' },
    });

    await bed.list(app);
    expect(await bed.listings.search(search)).toMatchObject([
      { listing: { name: 'Loyalty' }, developer: { name: 'Example Ltd' }, isInstalled: false },
    ]);
    const { installUrl } = unwrap(await bed.listings.detail(OTHER_STORE, app.id));
    expect(installUrl).toMatch(
      /^https:\/\/loyalty\.example\.com\/install\?plan=free&store_id=store_/,
    );
  });

  it('says what the store has already', async () => {
    await bed.list(app);
    await bed.code(app).then((code) => bed.trade(app, code));
    expect(unwrap(await bed.listings.detail(STORE, app.id)).isInstalled).toBe(true);
  });
});

describe('letting a listed app in (ADR-029)', () => {
  const consent = (scope = '') =>
    bed.consents.consent(OTHER_STORE, everything, bed.request(app, { scope }));

  it('is for stores of others only while it is listed', async () => {
    expect(reasonOf(await consent())).toBe('app_not_available');
    await bed.list(app);
    expect(unwrap(await consent()).permissions).toEqual(['products:read', 'orders:read']);
    await bed.listings.withdraw(MANAGER, app.id);
    expect(reasonOf(await consent())).toBe('app_not_available');
  });

  it('gives at most what was reviewed, however the app grew since', async () => {
    await bed.list(app);
    const wider = ['orders:read', 'products:read', 'customers:read'] as const;
    app = unwrap(await bed.apps.update(MANAGER, app.id, { permissions: wider }));

    expect(unwrap(await consent()).permissions).toEqual(['products:read', 'orders:read']);
    expect(await consent('customers:read')).toMatchObject({ error: { code: 'validation_error' } });
    // The partner's own stores are where they try it.
    const own = await bed.consents.consent(STORE, everything, bed.request(app));
    expect(unwrap(own).permissions).toHaveLength(3);

    await bed.apps.update(MANAGER, app.id, { permissions: ['products:read'] });
    expect(unwrap(await consent()).permissions).toEqual(['products:read']);
  });

  it('has nothing to give when the app asks for nothing that was reviewed', async () => {
    await bed.list(app);
    await bed.apps.update(MANAGER, app.id, { permissions: ['customers:read'] });
    expect(reasonOf(await consent())).toBe('app_not_available');
  });

  it('is under the name that was reviewed', async () => {
    await bed.list(app);
    expect(reasonOf(await bed.apps.update(MANAGER, app.id, { name: 'StoreBuilder' }))).toBe(
      'app_listed',
    );
    await bed.listings.submit(MANAGER, app.id, LISTING);
    expect(await bed.apps.update(MANAGER, app.id, { name: 'Loyalty' })).toMatchObject({ ok: true });
    await bed.listings.withdraw(MANAGER, app.id);
    expect(await bed.apps.update(MANAGER, app.id, { name: 'Points' })).toMatchObject({ ok: true });
  });
});

it('answers nothing about an app that is not there', async () => {
  const unknown = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;
  expect(await bed.listings.submit(MANAGER, unknown, LISTING)).toMatchObject({
    error: { code: 'not_found' },
  });
});
