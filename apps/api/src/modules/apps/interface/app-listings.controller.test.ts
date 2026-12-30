// The routes of the marketplace over memory: what they answer, against the contracts. The same
// routes over HTTP and PostgreSQL are in marketplace.int.test.ts.
import {
  getMarketplaceApp,
  listAppSubmissions,
  listMarketplaceApps,
  submitAppListing,
} from '@sb/contracts';
import { appError, encodeTypeId, err, ID_PREFIXES, ok } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  type AppsBed,
  appsBed,
  LISTING,
  MANAGER,
  ORGANIZATION,
  OTHER_STORE,
} from '../test-support/apps-testbed.ts';
import type { AppRecord } from '../application/app-ports.ts';
import { AppListingsController } from './app-listings.controller.ts';

const input = (parts: object) => parts as never;
const request = { headers: { cookie: 'session' } } as never;
const store = { storeId: OTHER_STORE } as never;
const orgId = encodeTypeId(ID_PREFIXES.organization, ORGANIZATION);
const refusal = (code: string) => ({ error: { code } });

let bed: AppsBed;
let app: AppRecord;
let controller: AppListingsController;

beforeEach(async () => {
  bed = appsBed();
  bed.partners.add(ORGANIZATION);
  ({ app } = await bed.register({ storeId: null }));
  controller = new AppListingsController(bed.listings, {
    manager: () => Promise.resolve(ok(MANAGER)),
  } as never);
});

const paramsOf = ({ id }: AppRecord) => ({ orgId, appId: encodeTypeId(ID_PREFIXES.app, id) });

describe('the listings of a partner', () => {
  it('are sent, shown and taken back', async () => {
    const sent = await controller.submit(input({ params: paramsOf(app), body: LISTING }), request);
    expect(submitAppListing.responses[201].parse(sent)).toEqual(sent);
    expect(sent).toMatchObject({ name: 'Loyalty', status: 'waiting', decidedAt: null });

    const listed = await controller.submissions(input({ params: { orgId } }), request);
    expect(listAppSubmissions.responses[200].parse(listed)).toEqual({ data: [sent] });

    await controller.withdraw(input({ params: paramsOf(app) }), request);
    const after = await controller.submissions(input({ params: { orgId } }), request);
    expect(after.data).toMatchObject([{ id: sent.id, status: 'withdrawn' }]);
  });

  it('are for whoever manages the organization, and nobody else', async () => {
    const outside = new AppListingsController(bed.listings, {
      manager: () => Promise.resolve(err(appError('forbidden', 'Not yours.'))),
    } as never);
    const params = paramsOf(app);

    for (const asked of [
      outside.submissions(input({ params }), request),
      outside.submit(input({ params, body: LISTING }), request),
      outside.withdraw(input({ params }), request),
    ]) {
      await expect(asked).rejects.toMatchObject(refusal('forbidden'));
    }
    expect(bed.records.listings).toEqual([]);
  });
});

describe('the marketplace of a store', () => {
  const search = (query: object) => controller.search(input({ query: { limit: 1, ...query } }));

  it('goes through the listed apps by page, and keeps a cursor to its own search', async () => {
    const { app: second } = await bed.register({ storeId: null, name: 'Parcels' });
    await bed.list(app);
    await bed.list(second);

    const first = await search({});
    expect(listMarketplaceApps.responses[200].parse(first)).toEqual(first);
    expect(first.data).toMatchObject([{ name: 'Loyalty', developer: 'Example Ltd' }]);
    const cursor = first.page.nextCursor;
    expect(first.page.hasMore).toBe(true);

    const next = await search({ cursor });
    expect(next.data).toMatchObject([{ name: 'Parcels' }]);
    expect(next.page).toEqual({ hasMore: false, nextCursor: null });
    await expect(search({ cursor, query: 'parcels' })).rejects.toHaveProperty('error');
    // An empty search is none.
    expect((await search({ query: '' })).data).toEqual(first.data);
  });

  it('shows an app with where its installation begins, once it is listed', async () => {
    const { appId } = paramsOf(app);
    const detail = () => controller.detail(store, input({ params: { appId } }));
    await expect(detail()).rejects.toMatchObject(refusal('not_found'));

    await bed.list(app);
    const shown = await detail();
    expect(getMarketplaceApp.responses[200].parse(shown)).toEqual(shown);
    expect(shown).toMatchObject({ appId, isInstalled: false, permissions: app.permissions });
    expect(shown.installUrl).toContain('store_id=store_');
  });
});
