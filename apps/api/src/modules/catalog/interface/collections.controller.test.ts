// Collections over HTTP and the in-memory test bed, through the tenant interceptor: the mapping
// of contract bodies to use-case changes and of collections back to bodies, statuses, `If-Match`
// and cursors. The same flows against PostgreSQL and the worker are in collections.int.test.ts.
import { Writable } from 'node:stream';

import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { COLLECTION_ROUTES, type Permission } from '@sb/contracts';
import { createUuidV7Generator, encodeTypeId, ID_PREFIXES, ok } from '@sb/core';
import { afterEach, describe, expect, it } from 'vitest';

import { loadApiEnv } from '../../../env.ts';
import { StoreAuditTrail } from '../../../runtime/audit/store-audit-trail.ts';
import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { EndpointInterceptor } from '../../../runtime/http/endpoint.ts';
import {
  createFastifyAdapter,
  initHttpApp,
  NEST_HTTP_OPTIONS,
} from '../../../runtime/http/http-app.ts';
import { ProblemFilter } from '../../../runtime/http/problem-filter.ts';
import { createLogger } from '../../../runtime/logging/logger.ts';
import { RuntimeModule } from '../../../runtime/runtime.module.ts';
import type { StoreAccess } from '../../../runtime/tenant/store-context.ts';
import { STORE_ACCESS } from '../../../runtime/tokens.ts';
import { COLLECTION_USE_CASES } from '../catalog.tokens.ts';
import {
  collectionsTestbed,
  type CollectionsTestbed,
} from '../test-support/collections-testbed.ts';
import { TEST_STORE } from '../test-support/testbed.ts';
import { CollectionsController } from './collections.controller.ts';

import { BROWSER_HEADERS } from '../../../../test/browser.ts';

const env = loadApiEnv({ overrides: { APP_ENV: 'test' } });
const logger = createLogger({
  service: 'api',
  level: 'silent',
  environment: 'test',
  version: '0',
  destination: new Writable({
    write: (_chunk, _encoding, callback) => {
      callback();
    },
  }),
});

const STORE = encodeTypeId(ID_PREFIXES.store, TEST_STORE);
const COLLECTIONS = `/admin/v1/stores/${STORE}/collections`;
const PERMISSIONS: ReadonlySet<Permission> = new Set([
  'collections:read',
  'collections:write',
  'collections:delete',
]);

const running: NestFastifyApplication[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()));
});

interface Reply {
  readonly status: number;
  readonly etag: string | undefined;
  readonly body: Record<string, unknown>;
}

interface World {
  readonly bed: CollectionsTestbed;
  readonly call: (
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    body?: object,
    headers?: Record<string, string>,
  ) => Promise<Reply>;
}

async function start(): Promise<World> {
  const bed = collectionsTestbed();
  const ids = createUuidV7Generator();
  const userId = ids.next();
  // Every request is the merchant's, with every collection permission.
  const access: StoreAccess = {
    resolve: (_request, storeId) =>
      Promise.resolve(
        ok({
          storeId,
          actor: {
            kind: 'user',
            userId,
            organizationRole: 'owner',
            storeRoleId: null,
            permissions: PERMISSIONS,
          },
        }),
      ),
  };
  const moduleRef = await Test.createTestingModule({
    imports: [RuntimeModule.forRoot(env, logger)],
    controllers: [CollectionsController],
    providers: [
      { provide: COLLECTION_USE_CASES, useValue: bed.useCases },
      { provide: STORE_ACCESS, useValue: access },
      { provide: UnitOfWork, useValue: { run: (_store: unknown, fn: () => unknown) => fn() } },
      { provide: StoreAuditTrail, useValue: { record: () => Promise.resolve() } },
      { provide: APP_FILTER, useClass: ProblemFilter },
      { provide: APP_INTERCEPTOR, useClass: EndpointInterceptor },
    ],
  }).compile();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest declares its options as a class; an object literal is its documented form
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(ids), {
    ...NEST_HTTP_OPTIONS,
    logger: false,
  });
  await initHttpApp(app, { env, logger, ids, contracts: [...COLLECTION_ROUTES] });
  running.push(app);
  return {
    bed,
    call: async (method, url, body, headers = {}) => {
      const response = await app.inject({
        method,
        url,
        headers: { ...BROWSER_HEADERS, ...headers },
        ...(body === undefined ? {} : { payload: body }),
      });
      return {
        status: response.statusCode,
        etag: response.headers.etag,
        body: response.body === '' ? {} : (JSON.parse(response.body) as Record<string, unknown>),
      };
    },
  };
}

/** A product of the test bed's store, priced `amount`, as a TypeID. */
async function product(bed: CollectionsTestbed, title: string, amount: number): Promise<string> {
  const created = await bed.catalog.useCases.createProduct.execute(TEST_STORE, {
    title,
    variants: [{ priceAmount: amount }],
  });
  if (!created.ok) throw new Error(created.error.message);
  return encodeTypeId(ID_PREFIXES.product, created.value.id);
}

describe('the collections API (API design §10.2)', () => {
  it('creates, reads, lists, changes and deletes a collection at its version', async () => {
    const { bed, call } = await start();
    const image = encodeTypeId(ID_PREFIXES.media, bed.catalog.addImage());

    const created = await call('POST', COLLECTIONS, {
      title: 'Desk lamps',
      imageId: image,
      seo: { title: 'Lamps', description: 'Bright' },
      published: true,
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      handle: 'desk-lamps',
      kind: 'manual',
      sortOrder: 'manual',
      image: { id: image },
      seo: { title: 'Lamps', description: 'Bright' },
      published: true,
      productsCount: 0,
      membershipPending: false,
    });
    const one = `${COLLECTIONS}/${String(created.body.id)}`;
    await call('POST', COLLECTIONS, { title: 'Floor lamps' });

    const read = await call('GET', one);
    expect(read.etag).toBe('"1"');
    expect(read.body).toMatchObject({ title: 'Desk lamps' });
    const first = await call('GET', `${COLLECTIONS}?sort=title&limit=1`);
    expect((first.body.data as { title: string }[]).map(({ title }) => title)).toEqual([
      'Desk lamps',
    ]);
    const cursor = (first.body.page as { nextCursor: string }).nextCursor;
    const second = await call('GET', `${COLLECTIONS}?sort=title&limit=1&cursor=${cursor}`);
    expect((second.body.data as { title: string }[]).map(({ title }) => title)).toEqual([
      'Floor lamps',
    ]);
    const newest = await call('GET', `${COLLECTIONS}?limit=1`);
    const older = await call(
      'GET',
      `${COLLECTIONS}?limit=1&cursor=${(newest.body.page as { nextCursor: string }).nextCursor}`,
    );
    expect(older.status).toBe(200);

    const changed = await call(
      'PATCH',
      one,
      { imageId: null, descriptionHtml: '<p>Hi</p>', seo: { title: null }, published: false },
      { 'if-match': '"1"' },
    );
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ image: null, published: false, version: 2 });
    const stale = await call('PATCH', one, { title: 'Lost' }, { 'if-match': '"1"' });
    expect(stale.status).toBe(412);

    expect((await call('DELETE', one, undefined, { 'if-match': '"1"' })).status).toBe(412);
    expect((await call('DELETE', one, undefined, { 'if-match': '"2"' })).status).toBe(204);
    expect((await call('GET', one)).status).toBe(404);
    const otherKind = encodeTypeId(ID_PREFIXES.product, TEST_STORE);
    expect((await call('GET', `${COLLECTIONS}/${otherKind}`)).status).toBe(404);
  });

  it('sets a manual collection’s products and pages them in its sort order', async () => {
    const { bed, call } = await start();
    const [a, b, c] = [
      await product(bed, 'Beta', 300),
      await product(bed, 'Alpha', 100),
      await product(bed, 'Gamma', 200),
    ];
    const created = await call('POST', COLLECTIONS, { title: 'Picks' });
    const one = `${COLLECTIONS}/${String(created.body.id)}`;

    const set = await call(
      'PUT',
      `${one}/products`,
      { productIds: [c, a, b] },
      { 'if-match': '"1"' },
    );
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ productsCount: 3, version: 2 });
    const stale = await call('PUT', `${one}/products`, { productIds: [] }, { 'if-match': '"1"' });
    expect(stale.status).toBe(412);

    const titles = async (): Promise<string[]> => {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page = await call(
          'GET',
          `${one}/products?limit=2${cursor === null ? '' : `&cursor=${cursor}`}`,
        );
        expect(page.status).toBe(200);
        seen.push(...(page.body.data as { title: string }[]).map(({ title }) => title));
        cursor = (page.body.page as { nextCursor: string | null }).nextCursor;
      } while (cursor !== null);
      return seen;
    };
    expect(await titles()).toEqual(['Gamma', 'Beta', 'Alpha']);
    await call('PATCH', one, { sortOrder: 'price_desc' }, { 'if-match': '"2"' });
    expect(await titles()).toEqual(['Beta', 'Gamma', 'Alpha']);
    await call('PATCH', one, { sortOrder: 'title_asc' }, { 'if-match': '"3"' });
    expect(await titles()).toEqual(['Alpha', 'Beta', 'Gamma']);

    // A cursor of another sort order is refused, not misread.
    const first = await call('GET', `${one}/products?limit=1`);
    await call('PATCH', one, { sortOrder: 'created_desc' }, { 'if-match': '"4"' });
    const moved = await call(
      'GET',
      `${one}/products?limit=1&cursor=${(first.body.page as { nextCursor: string }).nextCursor}`,
    );
    expect(moved.body).toMatchObject({ status: 422, errors: [{ code: 'invalid_cursor' }] });
  });

  it('creates an automated collection, pending until the worker matches it', async () => {
    const { call } = await start();
    const created = await call('POST', COLLECTIONS, {
      title: 'Summer',
      kind: 'automated',
      rules: [{ field: 'tag', relation: 'equals', value: 'summer' }],
      rulesMatch: 'any',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      kind: 'automated',
      rules: [{ field: 'tag', relation: 'equals', value: 'summer' }],
      rulesMatch: 'any',
      sortOrder: 'created_desc',
      membershipPending: true,
    });
    const refused = await call(
      'PUT',
      `${COLLECTIONS}/${String(created.body.id)}/products`,
      { productIds: [] },
      { 'if-match': '"1"' },
    );
    expect(refused.status).toBe(409);
  });
});
