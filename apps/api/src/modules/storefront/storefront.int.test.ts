// The Storefront API end to end (P3-WP3 Verify): HTTP into the API with PostgreSQL, Valkey and
// Meilisearch in containers. What each credential reaches; what shoppers see, and that nothing
// else ever shows, in any route; drafts of a theme with a preview token; filters and facets
// through the index the worker keeps; and the caching headers of real answers.
import { randomUUID } from 'node:crypto';

import {
  cacheTags,
  createPublishableKey,
  etagOf,
  PREVIEW_TOKEN_HEADER,
  PUBLISHABLE_KEY_HEADER,
  STOREFRONT_ROUTES,
} from '@sb/contracts';
import {
  parseKeyRing,
  SERVICE_TOKEN,
  type ServiceClaims,
  signToken,
} from '@sb/contracts/signed-token';
import { encodeTypeId, ID_PREFIXES, systemClock, type Uuid } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { EntitlementsService } from '../billing/index.ts';
import { PREVIEW_TOKEN } from '../themes/index.ts';

const { database } = inject('testServices');

type Body = Record<string, unknown>;

let harness: Harness;
let system: Pool;
let merchant: Merchant;
let other: Merchant;
let key: string;
let otherKey: string;

/** The catalog of the fixture, by the part it plays. */
interface Fixture {
  readonly lamp: Body;
  readonly shade: Body;
  readonly soldOut: Body;
  readonly draft: Body;
  readonly archived: Body;
  readonly deleted: Body;
  readonly lamps: Body;
  readonly hidden: Body;
  readonly soon: Body;
}

let fixture: Fixture;

async function admin(
  owner: Merchant,
  method: string,
  suffix: string,
  options: { readonly body?: unknown; readonly version?: unknown } = {},
) {
  return harness.call(method, `/admin/v1/stores/${owner.storeId}${suffix}`, {
    cookie: owner.cookie,
    ...(options.body === undefined ? {} : { body: options.body }),
    ...(options.version === undefined
      ? {}
      : { headers: { 'if-match': etagOf(Number(options.version)) } }),
  });
}

async function create(owner: Merchant, suffix: string, body: unknown): Promise<Body> {
  const created = await admin(owner, 'POST', suffix, { body });
  expect(created.status, created.text).toBe(201);
  return created.body;
}

async function createKey(owner: Merchant, allowedOrigins: string[] = []): Promise<Body> {
  return create(owner, '/publishable-keys', { name: 'Headless', allowedOrigins });
}

const shop = (path: string, headers: Record<string, string> = {}, publishableKey = key) =>
  harness.call('GET', `/storefront/v1${path}`, {
    headers: { [PUBLISHABLE_KEY_HEADER]: publishableKey, ...headers },
  });

const asService = (claims: ServiceClaims, path = '/store') =>
  harness.call('GET', `/storefront/v1${path}`, {
    headers: {
      authorization: `Bearer ${signToken(
        SERVICE_TOKEN,
        parseKeyRing(harness.env.STOREFRONT_SERVICE_KEYS),
        claims,
        systemClock.now(),
      )}`,
    },
  });

const ids = (body: Body) => (body.data as { id: string }[]).map(({ id }) => id);
const titles = (body: Body) => (body.data as { title: string }[]).map(({ title }) => title);

async function eventually(check: () => Promise<boolean>, what: string): Promise<void> {
  const until = performance.now() + 15_000;
  while (!(await check())) {
    if (performance.now() > until) throw new Error(`Not in time: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  merchant = await harness.merchantWithStore('shopfront');
  other = await harness.merchantWithStore('rival');
  key = String((await createKey(merchant)).key);
  otherKey = String((await createKey(other)).key);

  const lamp = await create(merchant, '/products', {
    title: 'Desk lamp',
    status: 'active',
    vendor: 'Lumen',
    productType: 'Lamp',
    tags: ['desk', 'sale'],
    descriptionHtml: '<p>Bright <script>alert(1)</script></p>',
    options: [{ name: 'Color', values: ['Black', 'White'] }],
    variants: [
      { optionValues: ['Black'], price: { amount: 5_000 }, compareAtPrice: { amount: 6_000 } },
      { optionValues: ['White'], price: { amount: 4_500 }, sku: 'LAMP-W' },
    ],
  });
  const shade = await create(merchant, '/products', {
    title: 'Lamp shade',
    status: 'active',
    vendor: 'Lumen',
    productType: 'Accessory',
    tags: ['sale'],
    variants: [{ price: { amount: 1_500 }, inventoryTracked: false }],
  });
  const soldOut = await create(merchant, '/products', {
    title: 'Arc lamp',
    status: 'active',
    vendor: 'North',
    productType: 'Lamp',
    variants: [{ price: { amount: 20_000 } }],
  });
  const draft = await create(merchant, '/products', {
    title: 'SECRET draft',
    vendor: 'Lumen',
    productType: 'Lamp',
    tags: ['sale'],
    variants: [{ price: { amount: 1 }, inventoryTracked: false }],
  });
  const archived = await create(merchant, '/products', {
    title: 'SECRET archived',
    status: 'archived',
    vendor: 'Lumen',
    variants: [{ price: { amount: 2 }, inventoryTracked: false }],
  });
  const deleted = await create(merchant, '/products', {
    title: 'SECRET deleted',
    status: 'active',
    vendor: 'Lumen',
  });

  const [, white] = lamp.variants as { id: string }[];
  const stocked = await admin(merchant, 'POST', '/inventory/adjustments', {
    body: { reason: 'received', changes: [{ variantId: white?.id, onHand: 3 }] },
  });
  expect(stocked.status, stocked.text).toBe(200);

  const lamps = await create(merchant, '/collections', { title: 'Lamps', published: true });
  const hidden = await create(merchant, '/collections', { title: 'SECRET collection' });
  const soon = await create(merchant, '/collections', { title: 'Accessories', published: true });
  for (const collection of [lamps, hidden]) {
    const filled = await admin(merchant, 'PUT', `/collections/${String(collection.id)}/products`, {
      body: {
        productIds: [soldOut, draft, lamp, archived, shade, deleted].map(({ id }) => id),
      },
      version: collection.version,
    });
    expect(filled.status, filled.text).toBe(200);
  }
  const gone = await admin(merchant, 'DELETE', `/products/${String(deleted.id)}`, {
    version: deleted.version,
  });
  expect(gone.status, gone.text).toBe(204);
  fixture = { lamp, shade, soldOut, draft, archived, deleted, lamps, hidden, soon };
}, 120_000);

afterAll(async () => {
  await harness.close();
  await system.end();
});

beforeEach(async () => {
  await harness.resetRateLimits();
});

describe('the store of a request (P3.3.1, P3.3.4)', () => {
  it('says which platform it runs on until its plan takes that away (P7.1.2)', async () => {
    const plain = await harness.merchantWithStore('unbranded');
    await system.query(
      `insert into platform.entitlement_overrides (store_id, key, value, reason, created_at, updated_at)
       values ($1, 'branding.remove_badge', 'true', 'test', now(), now())`,
      [plain.storeUuid],
    );
    await harness.api.get(EntitlementsService, { strict: false }).invalidate(plain.storeUuid);

    const reply = await asService({ storeId: plain.storeId });
    expect(reply.body).toMatchObject({ showsPlatformBadge: false });
  });

  it('is found by the host a service token names, or by its publishable key', async () => {
    const byHost = await asService({
      host: `${merchant.handle}.${harness.env.STORES_DOMAIN}:3000`,
    });
    const byId = await asService({ storeId: merchant.storeId });
    const byKey = await shop('/store');

    expect(byHost.status, byHost.text).toBe(200);
    expect(byHost.body).toEqual({
      id: merchant.storeId,
      handle: merchant.handle,
      name: merchant.storeName,
      status: 'trial',
      countryCode: 'DE',
      currencyCode: 'EUR',
      defaultLocale: 'de',
      timezone: 'Europe/Berlin',
      primaryDomain: `${merchant.handle}.${harness.env.STORES_DOMAIN}`,
      policies: [],
      home: { title: null, description: null },
      isPasswordProtected: false,
      // The trial's plan keeps it (BIL-006).
      showsPlatformBadge: true,
      accessKey: null,
      customerAccounts: true,
      checkout: {
        phone: 'optional',
        company: 'hidden',
        orderNotes: false,
        marketingOptIn: true,
        termsRequired: false,
      },
      tracking: {
        googleAnalyticsId: '',
        metaPixelId: '',
        tagManagerId: '',
        consent: 'where_required',
      },
      appExtensions: [],
      theme: expect.objectContaining({ slug: 'base' }) as unknown,
    });
    expect(byId.body).toEqual(byHost.body);
    expect(byKey.body).toEqual(byHost.body);
    expect(byHost.text).not.toContain(merchant.email);
  });

  it('is not found at an unknown host, nor at one that is not verified', async () => {
    const hostname = `pending-${randomUUID()}.example.com`;
    await system.query(
      `insert into platform.domains (store_id, hostname, kind, is_primary, verification_status,
         tls_status, created_at, updated_at)
       values ($1, $2, 'custom', false, 'pending', 'pending', now(), now())`,
      [merchant.storeUuid, hostname],
    );

    expect((await asService({ host: 'unknown.example.com' })).status).toBe(404);
    expect((await asService({ host: hostname })).status).toBe(404);
    await system.query(
      `update platform.domains set verification_status = 'verified'
      where hostname = $1`,
      [hostname],
    );
    const custom = await asService({ host: hostname });
    expect(custom.body.id).toBe(merchant.storeId);
    expect(custom.body.primaryDomain).not.toBe(hostname);
  });

  it('is refused without a credential, or with a wrong one, on every route', async () => {
    for (const route of STOREFRONT_ROUTES) {
      const url = route.path.replaceAll(/\{[^}]+\}/g, 'index');
      const anonymous = await harness.call('GET', url);
      const wrong = await harness.call('GET', url, {
        headers: { [PUBLISHABLE_KEY_HEADER]: `pk_${'x'.repeat(32)}` },
      });
      const session = await harness.call('GET', url, { cookie: merchant.cookie });

      expect([anonymous.status, wrong.status, session.status], route.operationId).toEqual([
        401, 401, 401,
      ]);
    }
  });

  it('is refused to a key’s other origins, and to a deleted key at once', async () => {
    const limited = await createKey(merchant, ['https://shop.example.com']);
    const value = String(limited.key);

    expect((await shop('/store', { origin: 'https://shop.example.com' }, value)).status).toBe(200);
    expect((await shop('/store', { origin: 'https://evil.example' }, value)).status).toBe(403);
    expect((await shop('/store', {}, value)).status).toBe(200);
    const deleted = await admin(merchant, 'DELETE', `/publishable-keys/${String(limited.id)}`);
    expect(deleted.status).toBe(204);
    expect((await shop('/store', {}, value)).status).toBe(401);
  });

  it('keeps at most twenty keys, also when they are created at once', async () => {
    const crowded = await harness.merchantWithStore('crowded');
    const path = createPublishableKey.path.replace('{storeId}', crowded.storeId);

    const replies = await Promise.all(
      Array.from({ length: 25 }, () =>
        harness.call('POST', path, { cookie: crowded.cookie, body: { name: 'Web' } }),
      ),
    );

    expect(replies.filter(({ status }) => status === 201)).toHaveLength(20);
    expect(replies.filter(({ status }) => status === 409)).toHaveLength(5);
  });

  it('answers only its profile while it is out of service', async () => {
    const closed = await harness.merchantWithStore('suspended');
    const closedKey = String((await createKey(closed)).key);
    await system.query(
      `update platform.stores set status = 'suspended', suspended_by = 'platform' where id = $1`,
      [closed.storeUuid],
    );

    const profile = await shop('/store', {}, closedKey);
    const products = await shop('/products', {}, closedKey);

    expect(profile.body.status).toBe('suspended');
    expect(products.status).toBe(403);
    expect(products.body).toMatchObject({ meta: { storeStatus: 'suspended' } });
  });
});

/** A ready image of an owner's library, as the worker leaves it; its TypeID. */
async function readyImage(owner: Merchant): Promise<string> {
  const id = randomUUID();
  await system.query(
    `insert into tenant.media (id, store_id, kind, status, storage_key, mime_type, byte_size,
       width, height, original_filename, created_at, updated_at)
     values ($1, $2, 'image', 'ready', $3, 'image/png', 100, 640, 480, 'logo.png', now(), now())`,
    [id, owner.storeUuid, `${owner.storeUuid}/${id}`],
  );
  return encodeTypeId(ID_PREFIXES.media, id as Uuid);
}

describe('what shoppers see (P3.3.2)', () => {
  it('shows a product with its variants, prices and availability', async () => {
    const { lamp } = fixture;
    const byHandle = await shop('/products/Desk-Lamp');
    const byId = await shop(`/products/${String(lamp.id)}`);

    expect(byHandle.status, byHandle.text).toBe(200);
    expect(byHandle.body).toMatchObject({
      id: lamp.id,
      handle: 'desk-lamp',
      descriptionHtml: '<p>Bright </p>',
      price: { amount: 4_500, currency: 'EUR' },
      // The white one's, which has no former price.
      compareAtPrice: null,
      priceVaries: true,
      available: true,
      options: [{ name: 'Color', values: ['Black', 'White'] }],
      variants: [
        {
          options: ['Black'],
          available: false,
          compareAtPrice: { amount: 6_000, currency: 'EUR' },
        },
        { options: ['White'], available: true, sku: 'LAMP-W', compareAtPrice: null },
      ],
    });
    expect(byId.body).toEqual(byHandle.body);
    // Nothing of the merchant's own: cost, stock counts, thresholds, the version.
    expect(byHandle.text).not.toMatch(/cost|onHand|inventory|version|status/i);
  });

  it('lists products by page, and exactly those asked for, in their order', async () => {
    const first = await shop('/products?limit=2&sort=title');
    const { nextCursor } = first.body.page as { nextCursor: string };
    const second = await shop(
      `/products?limit=2&sort=title&cursor=${encodeURIComponent(nextCursor)}`,
    );
    const { shade, draft, lamp } = fixture;
    const named = await shop(
      `/products?ids=${[shade, draft, lamp].map(({ id }) => String(id)).join(',')}`,
    );

    expect([...titles(first.body), ...titles(second.body)]).toEqual([
      'Arc lamp',
      'Desk lamp',
      'Lamp shade',
    ]);
    expect(second.body.page).toEqual({ nextCursor: null, hasMore: false });
    expect(ids(named.body)).toEqual([shade.id, lamp.id]);
    // A cursor of another sort is refused.
    const foreign = await shop(`/products?limit=2&cursor=${encodeURIComponent(nextCursor)}`);
    expect(foreign.status).toBe(422);
  });

  it('says in a list what a product comes in, and shows its next image (P5-WP10)', async () => {
    const images = [
      await readyImage(merchant),
      await readyImage(merchant),
      await readyImage(merchant),
    ];
    const dress = await create(merchant, '/products', {
      title: 'Slip dress',
      status: 'active',
      options: [
        { name: 'Color', values: ['Rose', 'Black'] },
        { name: 'Size', values: ['S', 'M'] },
      ],
      media: images,
      variants: ['Rose', 'Black'].flatMap((color) =>
        ['S', 'M'].map((size) => ({
          optionValues: [color, size],
          price: { amount: 9_000 },
          inventoryTracked: size === 'S',
        })),
      ),
    });
    const listed = await shop(`/products?ids=${String(dress.id)}`);
    const [summary] = listed.body.data as Record<string, unknown>[];

    expect(listed.status, listed.text).toBe(200);
    expect(summary).toMatchObject({
      featuredImage: { id: images[0] },
      secondImage: { id: images[1] },
      options: [
        { name: 'Color', values: ['Rose', 'Black'] },
        { name: 'Size', values: ['S', 'M'] },
      ],
    });
    const { variants } = (await shop('/products/slip-dress')).body as {
      variants: { id: string; options: string[]; available: boolean }[];
    };
    expect(summary?.variants).toEqual(
      variants.map(({ id, options, available }) => ({ id, options, available })),
    );
    const removed = await admin(merchant, 'DELETE', `/products/${String(dress.id)}`, {
      version: dress.version,
    });
    expect(removed.status, removed.text).toBe(204);
  });

  it('recommends what is closest: shared collections, then type, then vendor', async () => {
    const related = await shop('/products/desk-lamp/recommendations?limit=10');

    // All three share the collection; the arc lamp is also a lamp, the shade the same vendor's.
    expect(titles(related.body)).toEqual(['Arc lamp', 'Lamp shade']);
    expect((await shop('/products/nothing/recommendations')).status).toBe(404);
  });

  it('refuses a page after the merchant changed the collection’s order, instead of failing', async () => {
    const collection = await create(merchant, '/collections', {
      title: 'Reordered',
      published: true,
      sortOrder: 'title_asc',
    });
    const { lamp, shade } = fixture;
    const filled = await admin(merchant, 'PUT', `/collections/${String(collection.id)}/products`, {
      body: { productIds: [lamp.id, shade.id] },
      version: collection.version,
    });
    expect(filled.status, filled.text).toBe(200);
    const first = await shop('/collections/reordered/products?limit=1');
    const { nextCursor } = first.body.page as { nextCursor: string };
    const current = await admin(merchant, 'GET', `/collections/${String(collection.id)}`);
    const changed = await admin(merchant, 'PATCH', `/collections/${String(collection.id)}`, {
      body: { sortOrder: 'price_asc' },
      version: current.body.version,
    });
    expect(changed.status, changed.text).toBe(200);

    const next = await shop(
      `/collections/reordered/products?limit=1&cursor=${encodeURIComponent(nextCursor)}`,
    );

    expect(next.status, next.text).toBe(422);
  });

  it('lists published collections, and a collection in the merchant’s order', async () => {
    const collections = await shop('/collections');
    const collection = await shop('/collections/lamps');
    const products = await shop(`/collections/${String(fixture.lamps.id)}/products`);
    const byPrice = await shop('/collections/lamps/products?sort=price&limit=1');
    const { nextCursor } = byPrice.body.page as { nextCursor: string };
    const next = await shop(
      `/collections/lamps/products?sort=price&cursor=${encodeURIComponent(nextCursor)}`,
    );

    expect(titles(collections.body)).toEqual(['Accessories', 'Lamps', 'Reordered']);
    expect(collection.body).toMatchObject({ id: fixture.lamps.id, title: 'Lamps' });
    expect(titles(products.body)).toEqual(['Arc lamp', 'Desk lamp', 'Lamp shade']);
    expect(products.body.facets).toBeNull();
    expect([...titles(byPrice.body), ...titles(next.body)]).toEqual([
      'Lamp shade',
      'Desk lamp',
      'Arc lamp',
    ]);
  });
});

describe('sitemaps (P3.8.3)', () => {
  it('count and list every product and collection shoppers can see, and nothing else', async () => {
    const [counts, products, collections, pastTheEnd, listedProducts, listedCollections] =
      await Promise.all([
        shop('/sitemap'),
        shop('/sitemap/products'),
        shop('/sitemap/collections?page=1'),
        shop('/sitemap/products?page=2'),
        shop('/products?limit=100'),
        shop('/collections?limit=100'),
      ]);
    const handlesOf = (body: unknown) =>
      (body as { data: { handle: string }[] }).data.map(({ handle }) => handle).sort();
    const entries = (products.body as { data: { handle: string; updatedAt: string }[] }).data;

    expect(counts.status, counts.text).toBe(200);
    expect(counts.body).toEqual({
      products: entries.length,
      collections: handlesOf(listedCollections.body).length,
      // Content joined in P5-WP6 (pages.int.test.ts).
      pages: 0,
      blogs: 0,
      articles: 0,
    });
    expect(handlesOf(products.body)).toEqual(handlesOf(listedProducts.body));
    expect(handlesOf(collections.body)).toEqual(handlesOf(listedCollections.body));
    expect(entries.every(({ updatedAt }) => !Number.isNaN(Date.parse(updatedAt)))).toBe(true);
    expect(pastTheEnd.body).toEqual({ data: [] });
    // No resource has that address; a page out of range is a query error.
    expect((await shop('/sitemap/pages')).body).toEqual({ data: [] });
    expect((await shop('/sitemap/menus')).status).toBe(404);
    expect((await shop('/sitemap/products?page=0')).status).toBe(422);
  });
});

describe('what shoppers never see (P3.3.6)', () => {
  it('is a product or collection that is not published, by any route', async () => {
    const { draft, archived, deleted, hidden, lamps } = fixture;
    const secretProducts = [draft, archived, deleted].map(({ id }) => String(id));
    for (const id of [...secretProducts, 'secret-draft', 'secret-archived', 'secret-deleted']) {
      expect((await shop(`/products/${id}`)).status, id).toBe(404);
      expect((await shop(`/products/${id}/recommendations`)).status, id).toBe(404);
    }
    for (const id of [String(hidden.id), 'secret-collection']) {
      expect((await shop(`/collections/${id}`)).status, id).toBe(404);
      expect((await shop(`/collections/${id}/products`)).status, id).toBe(404);
      expect((await shop(`/collections/${id}/products?vendor=Lumen`)).status, id).toBe(404);
    }
    const lists = await Promise.all([
      shop('/products?limit=100'),
      shop(`/products?ids=${secretProducts.join(',')}`),
      shop('/products/desk-lamp/recommendations?limit=12'),
      shop('/collections?limit=100'),
      shop(`/collections?ids=${String(hidden.id)},${String(lamps.id)}`),
      shop('/collections/lamps/products?limit=100'),
      shop('/collections/lamps/products?sort=-createdAt&limit=100'),
      shop('/sitemap/products'),
      shop('/sitemap/collections'),
    ]);

    for (const list of lists) {
      expect(list.status, list.text).toBe(200);
      expect(list.text).not.toMatch(/secret/i);
      for (const id of secretProducts) expect(list.text).not.toContain(id);
    }
  });

  it('is anything of another store, whatever identifiers are sent', async () => {
    const { lamp, lamps } = fixture;
    const product = await shop(`/products/${String(lamp.id)}`, {}, otherKey);
    const named = await shop(`/products?ids=${String(lamp.id)}`, {}, otherKey);
    const collections = await shop(`/collections?ids=${String(lamps.id)}`, {}, otherKey);

    expect(product.status).toBe(404);
    expect([ids(named.body), ids(collections.body)]).toEqual([[], []]);
  });

  it('is an index entry that has fallen behind the catalog', async () => {
    // Taken down behind the index's back: no event, so no sync.
    const ghost = await create(merchant, '/products', {
      title: 'Ghost lamp',
      status: 'active',
      vendor: 'Ghost',
      variants: [{ price: { amount: 100 }, inventoryTracked: false }],
    });
    const collection = await create(merchant, '/collections', { title: 'Ghosts', published: true });
    await admin(merchant, 'PUT', `/collections/${String(collection.id)}/products`, {
      body: { productIds: [ghost.id] },
      version: collection.version,
    });
    const filtered = '/collections/ghosts/products?vendor=Ghost';
    await eventually(
      async () => ids((await shop(filtered)).body).length === 1,
      'the product is indexed',
    );

    await system.query(
      `update tenant.products set status = 'draft' where store_id = $1 and handle = 'ghost-lamp'`,
      [merchant.storeUuid],
    );

    const after = await shop(filtered);
    expect(after.status).toBe(200);
    expect(after.text).not.toContain('Ghost lamp');
  });
});

describe('hostile input', () => {
  const cursorOf = (body: unknown) =>
    Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const uuid = '0193c0a0-0000-7000-8000-0000000000a1';

  it.each([
    '/products/%00',
    '/products/%27%20or%201%3D1--',
    '/products/%00/recommendations',
    '/collections/%00',
    '/collections/%00/products',
    '/collections/lamps/products?vendor=%00',
    '/collections/lamps/products?vendor=%22%20OR%20%22',
    '/collections/lamps/products?price[gte]=99999999999999999999',
    `/products?sort=title&cursor=${cursorOf({ s: 'title:asc', v: ['\u0000', uuid] })}`,
    `/products?cursor=${cursorOf({ s: 'createdAt:desc', v: ['9999999-01-01', uuid] })}`,
    `/collections/lamps/products?cursor=${cursorOf({ s: 'default', v: ['title_asc', 'a', uuid] })}`,
    `/collections/lamps/products?cursor=${cursorOf({ s: 'default', v: ['manual', 2 ** 52, uuid] })}`,
    '/products?ids=,,,',
    '/theme/templates/%2e%2e%2fsecret',
  ])('%s is answered, never an internal error', async (path) => {
    const reply = await shop(path);

    expect([200, 400, 404, 422], reply.text).toContain(reply.status);
  });
});

describe('filters and facets (P3.3.2)', () => {
  const facetsPath = '/collections/lamps/products?facets=true';

  beforeAll(async () => {
    await eventually(async () => {
      const { body } = await shop(facetsPath);
      const facets = body.facets as {
        vendors: { count: number }[];
        availability: { available: number };
      } | null;
      const products = facets?.vendors.reduce((sum, { count }) => sum + count, 0);
      return products === 3 && facets?.availability.available === 2;
    }, 'the collection is indexed');
  });

  it('counts active products only', async () => {
    const { body } = await shop(facetsPath);

    expect(body.facets).toEqual({
      vendors: [
        { value: 'Lumen', count: 2 },
        { value: 'North', count: 1 },
      ],
      productTypes: [
        { value: 'Lamp', count: 2 },
        { value: 'Accessory', count: 1 },
      ],
      tags: [
        { value: 'sale', count: 2 },
        { value: 'desk', count: 1 },
      ],
      availability: { available: 2, unavailable: 1 },
      price: {
        min: { amount: 1_500, currency: 'EUR' },
        max: { amount: 20_000, currency: 'EUR' },
      },
      options: [
        {
          name: 'Color',
          values: [
            { value: 'Black', count: 1 },
            { value: 'White', count: 1 },
          ],
        },
      ],
    });
  });

  it.each([
    ['vendor=Lumen', ['Desk lamp', 'Lamp shade']],
    ['vendor=Lumen&vendor=North', ['Arc lamp', 'Desk lamp', 'Lamp shade']],
    ['productType=Lamp&available=true', ['Desk lamp']],
    ['available=false', ['Arc lamp']],
    ['tag=desk', ['Desk lamp']],
    ['price[gte]=1500&price[lt]=20000&sort=-price', ['Desk lamp', 'Lamp shade']],
    ['price[gt]=1500&price[lte]=20000&sort=price', ['Desk lamp', 'Arc lamp']],
    ['vendor=Lumen&sort=title', ['Desk lamp', 'Lamp shade']],
    ['vendor=Lumen&sort=-createdAt', ['Lamp shade', 'Desk lamp']],
    ['option=Color%3AWhite', ['Desk lamp']],
    ['option=color%3Awhite&option=Color%3AGreen', ['Desk lamp']],
    ['option=Color%3AGreen', []],
    ['vendor=Nobody', []],
    [`vendor=${encodeURIComponent('x" OR store_id != "')}`, []],
  ])('filters by %s', async (query, expected) => {
    const reply = await shop(`/collections/lamps/products?${query}`);

    expect(reply.status, reply.text).toBe(200);
    expect(titles(reply.body)).toEqual(expected);
  });

  it('pages through a filtered collection, in the merchant’s order and in a chosen one', async () => {
    for (const sort of ['', '&sort=title']) {
      const seen: string[] = [];
      let cursor = '';
      do {
        const { body, text, status } = await shop(
          `/collections/lamps/products?vendor=Lumen&limit=1${sort}${cursor}`,
        );
        expect(status, text).toBe(200);
        seen.push(...titles(body));
        const { nextCursor } = body.page as { nextCursor: string | null };
        cursor = nextCursor === null ? '' : `&cursor=${encodeURIComponent(nextCursor)}`;
      } while (cursor !== '');
      expect(seen).toEqual(['Desk lamp', 'Lamp shade']);
    }
  });

  it('refuses a cursor of other filters', async () => {
    const { body } = await shop('/collections/lamps/products?vendor=Lumen&limit=1');
    const { nextCursor } = body.page as { nextCursor: string };

    const foreign = await shop(
      `/collections/lamps/products?vendor=North&cursor=${encodeURIComponent(nextCursor)}`,
    );

    expect(foreign.status).toBe(422);
  });

  it('counts a facet without its own filter', async () => {
    const { body } = await shop(`${facetsPath}&vendor=North`);
    const facets = body.facets as { vendors: unknown[]; productTypes: unknown[] };

    expect(facets.vendors).toHaveLength(2);
    expect(facets.productTypes).toEqual([{ value: 'Lamp', count: 1 }]);
  });
});

describe('search (P3.7.1)', () => {
  const search = (query: string, publishableKey = key) =>
    shop(`/search?${query}`, {}, publishableKey);

  beforeAll(async () => {
    await eventually(
      async () => ids((await search('q=lamp')).body).length === 3,
      'the products are searchable',
    );
  });

  it.each([
    ['q=lamp', ['Desk lamp', 'Lamp shade', 'Arc lamp']],
    ['q=shdae', ['Lamp shade']],
    ['q=lumen', ['Desk lamp', 'Lamp shade']],
    ['q=lamp&sort=price', ['Lamp shade', 'Desk lamp', 'Arc lamp']],
    ['q=lamp&sort=-title', ['Lamp shade', 'Desk lamp', 'Arc lamp']],
    ['q=lamp&available=false', ['Arc lamp']],
    ['q=lamp&option=Color%3ABlack', ['Desk lamp']],
    ['q=secret', []],
    ['q=lamp&vendor=Nobody', []],
  ])('finds what %s asks for, and only active products', async (query, expected) => {
    const reply = await search(query);

    expect(reply.status, reply.text).toBe(200);
    const found = titles(reply.body);
    // By relevance, the order among equals is the engine's own.
    expect(query.includes('sort=') ? found : [...found].sort()).toEqual(
      query.includes('sort=') ? expected : [...expected].sort(),
    );
    // The engine's count: the ghost lamp above, hidden behind the index's back, is in it.
    expect(reply.body.total).toBeGreaterThanOrEqual(expected.length);
    expect(reply.body.total).toBeLessThanOrEqual(expected.length + 1);
  });

  it('counts the facets of the results', async () => {
    const { body } = await search('q=lamp&facets=true&vendor=Lumen');
    const facets = body.facets as { vendors: unknown[]; productTypes: unknown[] };

    // With the ghost lamp's vendor when that test ran first: the index has not seen it go.
    expect(facets.vendors).toEqual(
      expect.arrayContaining([
        { value: 'Lumen', count: 2 },
        { value: 'North', count: 1 },
      ]),
    );
    expect(facets.productTypes).toEqual([
      { value: 'Accessory', count: 1 },
      { value: 'Lamp', count: 1 },
    ]);
  });

  it('pages through the results, with a cursor of these words only', async () => {
    const seen: string[] = [];
    let cursor = '';
    do {
      const { body, text, status } = await search(`q=lamp&sort=title&limit=2${cursor}`);
      expect(status, text).toBe(200);
      seen.push(...titles(body));
      const { nextCursor } = body.page as { nextCursor: string | null };
      cursor = nextCursor === null ? '' : `&cursor=${encodeURIComponent(nextCursor)}`;
      if (nextCursor !== null) {
        const other = await search(`q=shade&sort=title&limit=2${cursor}`);
        expect(other.status).toBe(422);
      }
    } while (cursor !== '');

    expect(seen).toEqual(['Arc lamp', 'Desk lamp', 'Lamp shade']);
  });

  it('never finds another store’s products', async () => {
    const reply = await search('q=lamp', otherKey);
    const suggested = await shop('/search/suggest?q=lam', {}, otherKey);

    expect(reply.status, reply.text).toBe(200);
    expect(reply.body).toMatchObject({ data: [], total: 0 });
    expect(suggested.body).toEqual({ products: [], collections: [] });
  });

  it('suggests products while a shopper types, and published collections by title', async () => {
    const reply = await shop('/search/suggest?q=lam&limit=2');
    const hidden = await shop('/search/suggest?q=secret');

    expect(reply.status, reply.text).toBe(200);
    expect(reply.body.products).toHaveLength(2);
    expect(reply.body.collections).toEqual([
      { id: fixture.lamps.id, handle: 'lamps', title: 'Lamps' },
    ]);
    expect(reply.headers.get('cache-control')).toBe('private, max-age=30');
    expect(hidden.body).toEqual({ products: [], collections: [] });
  });

  it.each([
    '/search',
    '/search?q=',
    `/search?q=${'x'.repeat(201)}`,
    '/search?q=lamp&option=Color',
    '/search?q=%22%20OR%20store_id%20!%3D%20%22',
    '/search/suggest?q=lamp&limit=0',
    '/search/suggest?q=%25_%5C',
  ])('answers %s without failing', async (path) => {
    const reply = await shop(path);

    expect([200, 422], reply.text).toContain(reply.status);
    expect(reply.text).not.toContain('SECRET');
  });
});

describe('the theme (P3.3.3)', () => {
  async function publishedTheme(): Promise<string> {
    const { body } = await admin(merchant, 'GET', '/themes');
    const found = (body.data as { id: string; role: string }[]).find(
      ({ role }) => role === 'published',
    );
    return found?.id ?? '';
  }

  it('opens a preview with the session the Admin API makes, for its theme alone (P5.1.3)', async () => {
    const id = await publishedTheme();
    const session = await admin(merchant, 'POST', `/themes/${id}/preview-session`);
    expect(session.status, session.text).toBe(200);
    const shown = await shop('/theme', { [PREVIEW_TOKEN_HEADER]: String(session.body.token) });
    expect(shown.body).toMatchObject({ id, draft: true });
    expect((await admin(other, 'POST', `/themes/${id}/preview-session`)).status).toBe(404);
  });

  function previewOf(themeId: string, storeId = merchant.storeId): Record<string, string> {
    const token = signToken(
      PREVIEW_TOKEN,
      parseKeyRing(harness.env.PREVIEW_TOKEN_KEYS),
      { storeId, themeId, userId: merchant.userId },
      systemClock.now(),
    );
    return { [PREVIEW_TOKEN_HEADER]: token };
  }

  it('is the published one, with its settings and templates', async () => {
    const theme = await shop('/theme');
    const template = await shop('/theme/templates/index');
    const id = await publishedTheme();

    expect(theme.status, theme.text).toBe(200);
    expect(theme.body).toMatchObject({ id, slug: 'base', settings: {}, draft: false });
    expect(theme.body.templates).toEqual(expect.arrayContaining(['index', 'group.header']));
    expect(template.body).toMatchObject({ themeId: id, key: 'index' });
    expect((await shop('/theme/templates/product.gift')).status).toBe(404);
  });

  it('never shows unpublished changes without a preview token, and shows them with one', async () => {
    const id = await publishedTheme();
    const before = await admin(merchant, 'GET', `/themes/${id}/settings`);
    const changed = await admin(merchant, 'PUT', `/themes/${id}/settings`, {
      body: { settings: { colorAccent: '#123456' } },
      version: before.body.version,
    });
    expect(changed.status, changed.text).toBe(200);

    const shopper = await shop('/theme');
    const preview = await shop('/theme', previewOf(id));
    const template = await shop('/theme/templates/index', previewOf(id));

    expect(shopper.text).not.toContain('#123456');
    expect(shopper.body).toMatchObject({ settings: {}, draft: false });
    expect(preview.body).toMatchObject({ id, settings: { colorAccent: '#123456' }, draft: true });
    for (const draft of [preview, template]) {
      expect(draft.headers.get('cache-control')).toBe('private, no-store');
      expect(draft.headers.get('x-cache-tags')).not.toContain('theme:');
    }

    const published = await admin(merchant, 'POST', `/themes/${id}/publish`);
    expect(published.status, published.text).toBe(200);
    expect((await shop('/theme')).body.settings).toEqual({ colorAccent: '#123456' });
  });

  it('answers the library images its image settings name, of its own store only', async () => {
    const id = await publishedTheme();
    const [mine, theirs] = [await readyImage(merchant), await readyImage(other)];
    const header = `/themes/${id}/templates/group.header`;
    for (const [mediaId, expected] of [
      [mine, [mine]],
      [theirs, []],
    ] as const) {
      const current = await admin(merchant, 'GET', header);
      const changed = await admin(merchant, 'PUT', header, {
        body: {
          document: {
            schemaVersion: 1,
            sections: { header: { type: 'header', settings: { logo: { mediaId, alt: 'Logo' } } } },
            order: ['header'],
          },
        },
        version: current.body.version,
      });
      expect(changed.status, changed.text).toBe(200);

      const preview = await shop('/theme/templates/group.header', previewOf(id));
      const images = preview.body.images as { id: string; width: number; sizes: unknown[] }[];
      expect(images.map((image) => image.id)).toEqual(expected);
      expect(images.every(({ width, sizes }) => width === 640 && sizes.length > 0)).toBe(true);
      // The published template does not name the draft's image.
      expect((await shop('/theme/templates/group.header')).body.images).toEqual([]);
    }
    expect((await shop('/theme')).body.images).toEqual([]);
  });

  it('shows a theme to who has a preview link of it, until it is revoked (P5.4.5)', async () => {
    const id = await publishedTheme();
    const links = `/themes/${id}/preview-links`;
    const made = await admin(merchant, 'POST', links, { body: { expiresInDays: 1 } });
    expect(made.status, made.text).toBe(201);
    const { link, token } = made.body as { link: { id: string }; token: string };
    const preview = { [PREVIEW_TOKEN_HEADER]: token };

    expect((await shop('/theme', preview)).body).toMatchObject({ id, draft: true });
    expect((await shop('/theme', preview, otherKey)).status).toBe(401);
    // The token is answered once; the store keeps its hash.
    expect((await admin(merchant, 'GET', links)).text).not.toContain(token);
    const stored = await system.query(
      `select row_to_json(l)::text as row from tenant.preview_links l where store_id = $1`,
      [merchant.storeUuid],
    );
    expect(JSON.stringify(stored.rows)).not.toContain(token);

    const revoked = await admin(merchant, 'DELETE', `${links}/${link.id}`);
    expect(revoked.status, revoked.text).toBe(204);
    expect((await shop('/theme', preview)).status).toBe(401);
    expect((await admin(merchant, 'GET', links)).body.data).toEqual([]);
    expect((await admin(merchant, 'DELETE', `${links}/${link.id}`)).status).toBe(404);
  });

  it('refuses a preview token of another store, and finds no theme that is not the store’s', async () => {
    const id = await publishedTheme();
    const foreign = await shop('/theme', previewOf(id, other.storeId));
    const stolen = await shop('/theme', previewOf(id), otherKey);
    const unknown = await shop('/theme', previewOf(`thi_${'0'.repeat(26)}`));
    const theirs = await shop('/theme', previewOf(id, other.storeId), otherKey);

    expect([foreign.status, stolen.status]).toEqual([401, 401]);
    expect([unknown.status, theirs.status]).toEqual([404, 404]);
  });
});

describe('caching (P3.3.5)', () => {
  const tagsOf = (reply: { headers: Headers }) =>
    (reply.headers.get('x-cache-tags') ?? '').split(',');

  it('answers 304 until the product changes', async () => {
    const path = `/products/${String(fixture.soldOut.id)}`;
    const first = await shop(path);
    const etag = first.headers.get('etag') ?? '';
    const again = await shop(path, { 'if-none-match': etag });
    const current = await admin(merchant, 'GET', path);
    await admin(merchant, 'PATCH', path, {
      body: { seo: { title: 'Arc' } },
      version: current.body.version,
    });
    const changed = await shop(path, { 'if-none-match': etag });

    expect(again.status).toBe(304);
    expect(again.text).toBe('');
    expect(changed.status).toBe(200);
    expect(changed.body.seo).toEqual({ title: 'Arc', description: null });
  });

  it('tags each answer with what it shows', async () => {
    const { lamp, shade, soldOut, draft, lamps } = fixture;
    const store = cacheTags.store(merchant.storeId);
    const [lampTag, shadeTag, arcTag, draftTag] = [lamp, shade, soldOut, draft].map(({ id }) =>
      cacheTags.product(String(id)),
    );
    const collection = cacheTags.collection(String(lamps.id));

    expect(tagsOf(await shop('/products/desk-lamp'))).toEqual([store, lampTag]);
    expect(tagsOf(await shop('/collections/lamps'))).toEqual([store, collection]);
    expect(tagsOf(await shop('/collections/lamps/products'))).toEqual([
      store,
      collection,
      arcTag,
      lampTag,
      shadeTag,
    ]);
    // A draft asked for by name: the list changes when it becomes active.
    expect(tagsOf(await shop(`/products?ids=${String(draft.id)}`))).toEqual([store, draftTag]);
    const theme = await shop('/theme');
    expect(tagsOf(theme)).toEqual([store, cacheTags.theme(String(theme.body.id))]);
  });

  it('keeps an answer no tag covers for a moment only', async () => {
    const freshness = async (path: string) => (await shop(path)).headers.get('cache-control');

    expect(await freshness('/collections/lamps/products')).toBe('private, no-cache');
    for (const path of [
      '/products',
      '/collections',
      '/products/desk-lamp/recommendations',
      '/collections/lamps/products?vendor=Lumen',
      '/collections/lamps/products?facets=true',
    ]) {
      expect(await freshness(path), path).toBe('private, max-age=30');
    }
  });
});
