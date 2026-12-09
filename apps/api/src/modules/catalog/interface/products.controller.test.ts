// Products over HTTP and the in-memory test bed, through the tenant interceptor: the mapping of
// contract bodies to use-case changes and of products back to bodies, statuses, `If-Match` and
// cursors. The same flows against PostgreSQL are in catalog.int.test.ts, and every role against
// every route in authorization.int.test.ts.
import { Writable } from 'node:stream';

import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { CATALOG_ROUTES, type Permission } from '@sb/contracts';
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
import { CATALOG_USE_CASES } from '../catalog.tokens.ts';
import { catalogTestbed, type CatalogTestbed, TEST_STORE } from '../test-support/testbed.ts';
import { ProductsController } from './products.controller.ts';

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
const PRODUCTS = `/admin/v1/stores/${STORE}/products`;
const PERMISSIONS: ReadonlySet<Permission> = new Set([
  'products:read',
  'products:write',
  'products:delete',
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
  readonly bed: CatalogTestbed;
  readonly call: (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    body?: object,
    headers?: Record<string, string>,
  ) => Promise<Reply>;
}

async function start(): Promise<World> {
  const bed = catalogTestbed();
  const ids = createUuidV7Generator();
  const userId = ids.next();
  // Every request is the merchant's, with every product permission.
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
    controllers: [ProductsController],
    providers: [
      { provide: CATALOG_USE_CASES, useValue: bed.useCases },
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
  await initHttpApp(app, { env, logger, ids, contracts: [...CATALOG_ROUTES] });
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

describe('the products API (API design §10.2)', () => {
  it('creates, reads and changes a product with its variants and media', async () => {
    const { bed, call } = await start();
    const image = encodeTypeId(ID_PREFIXES.media, bed.addImage());

    const created = await call('POST', PRODUCTS, {
      title: 'Linen Shirt',
      descriptionHtml: '<p>Soft</p><script>x</script>',
      seo: { title: 'Linen shirt', description: '' },
      options: [{ name: 'Size', values: ['S', 'M'] }],
      variants: [
        {
          optionValues: ['S'],
          sku: 'LS-S',
          price: { amount: 2000 },
          compareAtPrice: { amount: 2500 },
          cost: { amount: 900 },
          weightGrams: 200,
          inventoryPolicy: 'continue',
          lowStockThreshold: 3,
          mediaId: image,
        },
        { optionValues: ['M'], sku: '', price: { amount: 2200 }, compareAtPrice: null },
      ],
      media: [image],
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      title: 'Linen Shirt',
      handle: 'linen-shirt',
      descriptionHtml: '<p>Soft</p>',
      seo: { title: 'Linen shirt', description: null },
      options: [{ name: 'Size', position: 1, values: ['S', 'M'] }],
      variants: [
        {
          title: 'S',
          sku: 'LS-S',
          price: { amount: 2000 },
          compareAtPrice: { amount: 2500 },
          cost: { amount: 900 },
          weightGrams: 200,
          inventoryPolicy: 'continue',
          lowStockThreshold: 3,
          mediaId: image,
        },
        { title: 'M', sku: null, compareAtPrice: null, cost: null, mediaId: null },
      ],
      media: [{ id: image, position: 1, width: 800, height: 600 }],
      publishedAt: null,
      version: 1,
    });
    const id = String(created.body.id);
    const [small] = created.body.variants as { id: string }[];

    const read = await call('GET', `${PRODUCTS}/${id}`);
    expect(read.status).toBe(200);
    expect(read.etag).toBe('"1"');

    const changed = await call(
      'PATCH',
      `${PRODUCTS}/${id}`,
      {
        status: 'active',
        vendor: 'Acme',
        variants: [{ id: small?.id, cost: null, mediaId: null }],
        media: [],
      },
      { 'if-match': '"1"' },
    );
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({
      status: 'active',
      vendor: 'Acme',
      variants: [{ id: small?.id, sku: 'LS-S', cost: null, mediaId: null }],
      media: [],
      version: 2,
    });
    expect(changed.body.publishedAt).toBe(bed.clock.now().toISOString());
  });

  it('answers 412 with the product on an old version, and 404 for an unknown one', async () => {
    const { call } = await start();
    const created = await call('POST', PRODUCTS, { title: 'Lamp' });
    const id = String(created.body.id);

    const stale = await call('PATCH', `${PRODUCTS}/${id}`, { title: 'X' }, { 'if-match': '"9"' });
    expect(stale.status).toBe(412);
    expect(stale.body).toMatchObject({ code: 'version_conflict', current: { title: 'Lamp' } });

    const staleDelete = await call('DELETE', `${PRODUCTS}/${id}`, undefined, {
      'if-match': '"9"',
    });
    expect(staleDelete.status).toBe(412);
    expect(
      (await call('DELETE', `${PRODUCTS}/${id}`, undefined, { 'if-match': '"1"' })).status,
    ).toBe(204);
    expect((await call('GET', `${PRODUCTS}/${id}`)).status).toBe(404);
    // An identifier of another kind names no product.
    expect(
      (await call('GET', `${PRODUCTS}/${encodeTypeId(ID_PREFIXES.media, TEST_STORE)}`)).status,
    ).toBe(404);
  });

  it('duplicates, with a title and handle or without', async () => {
    const { call } = await start();
    const created = await call('POST', PRODUCTS, { title: 'Lamp' });
    const id = String(created.body.id);

    const copy = await call('POST', `${PRODUCTS}/${id}/duplicate`, {});
    expect(copy.status).toBe(201);
    expect(copy.body).toMatchObject({ title: 'Lamp', handle: 'lamp-2', status: 'draft' });
    const named = await call('POST', `${PRODUCTS}/${id}/duplicate`, {
      title: 'Desk Lamp',
      handle: 'desk-lamp',
      status: 'active',
    });
    expect(named.body).toMatchObject({ title: 'Desk Lamp', handle: 'desk-lamp', status: 'active' });
  });

  it('lists in pages by every sort, with expansions', async () => {
    const { bed, call } = await start();
    const image = encodeTypeId(ID_PREFIXES.media, bed.addImage());
    for (const title of ['Cup', 'Bowl', 'Amphora']) {
      expect((await call('POST', PRODUCTS, { title, media: [image] })).status).toBe(201);
      bed.clock.advance(1000);
    }

    for (const sort of ['title', '-updatedAt', 'createdAt']) {
      const titles: string[] = [];
      let cursor: string | null = null;
      do {
        const query = `limit=2&sort=${sort}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
        const page = await call('GET', `${PRODUCTS}?${query}`);
        expect(page.status).toBe(200);
        titles.push(...(page.body.data as { title: string }[]).map(({ title }) => title));
        cursor = (page.body.page as { nextCursor: string | null }).nextCursor;
      } while (cursor !== null);
      expect(titles, sort).toEqual(
        sort === 'title'
          ? ['Amphora', 'Bowl', 'Cup']
          : sort === 'createdAt'
            ? ['Cup', 'Bowl', 'Amphora']
            : ['Amphora', 'Bowl', 'Cup'],
      );
    }

    const expanded = await call('GET', `${PRODUCTS}?limit=1&expand=variants,media&q=cup`);
    expect(expanded.body.data).toEqual([
      expect.objectContaining({
        title: 'Cup',
        variantCount: 1,
        priceRange: { min: { amount: 0 }, max: { amount: 0 } },
        featuredMedia: expect.objectContaining({ id: image, position: 1 }) as unknown,
        variants: [expect.objectContaining({ title: 'Default' })],
        media: [expect.objectContaining({ id: image })],
      }),
    ]);
    const plain = await call('GET', `${PRODUCTS}?status=draft&vendor=x&productType=y&tag=z`);
    expect(plain.body.data).toEqual([]);
  });
});
