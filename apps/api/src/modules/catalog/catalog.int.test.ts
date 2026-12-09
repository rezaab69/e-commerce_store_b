// Products end to end (P2-WP2 Verify): HTTP into the API with PostgreSQL and Valkey in containers.
// Tables are read as the system role to see what the API stored: rows, soft deletes and the
// outbox's `product.*` events. Ready media are written straight into the library's table, as the
// worker leaves them; the media tests prove the way there.
import { randomUUID } from 'node:crypto';

import { decodeTypeId, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { XSS_PAYLOADS } from '../../runtime/security/xss-corpus.ts';

interface VariantBody {
  readonly id: string;
  readonly title: string;
  readonly optionValues: string[];
  readonly sku: string | null;
  readonly price: { readonly amount: number };
  readonly mediaId: string | null;
}

interface ProductBody {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  readonly descriptionHtml: string;
  readonly status: string;
  readonly version: number;
  readonly options: { name: string; position: number; values: string[] }[];
  readonly variants: VariantBody[];
  readonly media: { id: string; position: number; image: unknown }[];
}

const services = inject('testServices');

let harness: Harness;
let system: Pool;
let merchant: Merchant;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: services.database.system });
  merchant = await harness.merchantWithStore('catalog');
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

function path(suffix = ''): string {
  return `/admin/v1/stores/${merchant.storeId}/products${suffix}`;
}

function ifMatch(version: number): Record<string, string> {
  return { 'if-match': `"${String(version)}"` };
}

function uuidOf(entity: 'product' | 'media', typeId: string): string {
  const decoded = decodeTypeId(ID_PREFIXES[entity], typeId);
  if (!decoded.ok) throw new Error(`not a ${entity} id: ${typeId}`);
  return decoded.value;
}

function uuidOfUser(typeId: string): string {
  const decoded = decodeTypeId(ID_PREFIXES.user, typeId);
  if (!decoded.ok) throw new Error(`not a user id: ${typeId}`);
  return decoded.value;
}

async function create(body: Record<string, unknown>): Promise<ProductBody> {
  const reply = await harness.call('POST', path(), { cookie: merchant.cookie, body });
  expect(reply.status, reply.text).toBe(201);
  return reply.body as unknown as ProductBody;
}

async function patch(product: ProductBody, body: Record<string, unknown>) {
  return harness.call('PATCH', path(`/${product.id}`), {
    cookie: merchant.cookie,
    headers: ifMatch(product.version),
    body,
  });
}

/** A ready image of the store's library, as the worker leaves it; its TypeID. */
async function readyImage(status = 'ready'): Promise<string> {
  const id = randomUUID();
  await system.query(
    `insert into tenant.media (id, store_id, kind, status, storage_key, mime_type, byte_size,
       width, height, original_filename, created_at, updated_at)
     values ($1, $2, 'image', $3, $4, 'image/png', 100, $5, $5, 'a.png', now(), now())`,
    [
      id,
      merchant.storeUuid,
      status,
      `${merchant.storeUuid}/${id}`,
      status === 'ready' ? 640 : null,
    ],
  );
  return encodeTypeId(ID_PREFIXES.media, id as Uuid);
}

/** The outbox's events of a product, oldest first. */
async function eventsOf(productId: string) {
  const { rows } = await system.query<{
    type: string;
    actor_type: string;
    actor_id: string | null;
    payload: { data: Record<string, unknown> } & Record<string, unknown>;
  }>(
    `select type, actor_type, actor_id, payload from platform.outbox_events
     where aggregate_id = $1 order by occurred_at, id`,
    [uuidOf('product', productId)],
  );
  return rows;
}

describe('products (P2-WP2 Verify)', () => {
  it('are created with a default variant, and each change is an event in the outbox', async () => {
    const product = await create({ title: 'Linen Shirt' });

    expect(product).toMatchObject({
      title: 'Linen Shirt',
      handle: 'linen-shirt',
      status: 'draft',
      version: 1,
      options: [],
      variants: [{ title: 'Default', optionValues: [], price: { amount: 0 } }],
      media: [],
    });
    const got = await harness.call('GET', path(`/${product.id}`), { cookie: merchant.cookie });
    expect(got.status).toBe(200);
    expect(got.headers.get('etag')).toBe('"1"');

    const events = await eventsOf(product.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'product.created',
      actor_type: 'user',
      actor_id: uuidOfUser(merchant.userId),
    });
    expect(JSON.stringify(events[0]?.payload)).toContain('"handle":"linen-shirt"');
  });

  it('follow their options, keep their variants, and need the current version', async () => {
    const product = await create({
      title: 'Wool Scarf',
      options: [{ name: 'Color', values: ['Red', 'Blue'] }],
      variants: [
        { optionValues: ['Red'], sku: 'SC-R', price: { amount: 1500 } },
        { optionValues: ['Blue'], sku: 'SC-B', price: { amount: 1600 } },
      ],
    });
    const [red, blue] = product.variants;

    const grown = await patch(product, {
      options: [
        { name: 'Color', values: ['Red', 'Blue', 'Green'] },
        { name: 'Size', values: ['One size'] },
      ],
    });
    expect(grown.status, grown.text).toBe(200);
    const after = grown.body as unknown as ProductBody;
    expect(after.version).toBe(2);
    expect(after.variants.map(({ id, title, sku }) => [id, title, sku])).toEqual([
      [red?.id, 'Red / One size', 'SC-R'],
      [blue?.id, 'Blue / One size', 'SC-B'],
      [expect.any(String), 'Green / One size', null],
    ]);

    // The old version is refused, with the product as it is now.
    const stale = await patch(product, { title: 'Old' });
    expect(stale.status).toBe(412);
    expect(stale.text).toContain('"version":2');

    // Values swap between the kept variants: the unique index never sees two alike.
    const swapped = await patch(after, {
      variants: [
        { id: red?.id, optionValues: ['Blue', 'One size'] },
        { id: blue?.id, optionValues: ['Red', 'One size'] },
      ],
    });
    expect(swapped.status, swapped.text).toBe(200);
    const final = swapped.body as unknown as ProductBody;
    expect(final.variants.map(({ id, title }) => [id, title])).toEqual([
      [red?.id, 'Blue / One size'],
      [blue?.id, 'Red / One size'],
    ]);
    // The variant left out is soft-deleted: orders may still refer to it.
    const { rows } = await system.query<{ deleted: number }>(
      `select count(*)::int as deleted from tenant.product_variants
       where product_id = $1 and deleted_at is not null`,
      [uuidOf('product', product.id)],
    );
    expect(rows[0]?.deleted).toBe(1);
    expect((await eventsOf(product.id)).map(({ type }) => type)).toEqual([
      'product.created',
      'product.updated',
      'product.updated',
    ]);
  });

  it('answer every invalid field at once', async () => {
    const reply = await harness.call('POST', path(), {
      cookie: merchant.cookie,
      body: {
        title: 'Bad',
        options: [
          { name: 'Size', values: ['S', 's'] },
          { name: 'size', values: ['A'] },
        ],
        media: [await readyImage('processing')],
      },
    });
    expect(reply.status).toBe(422);
    expect(reply.text).toContain('options[0].values[1]');
    expect(reply.text).toContain('options[1].name');

    const notReady = await harness.call('POST', path(), {
      cookie: merchant.cookie,
      body: { title: 'Bad', media: [await readyImage('processing')] },
    });
    expect(notReady.status).toBe(422);
    expect(notReady.text).toContain('media[0]');
  });

  it('sanitize their description on write', async () => {
    for (const payload of XSS_PAYLOADS.slice(0, 10)) {
      const product = await create({ title: 'Story', descriptionHtml: `<p>Hi</p>${payload}` });
      const { rows } = await system.query<{ description_html: string }>(
        'select description_html from tenant.products where id = $1',
        [uuidOf('product', product.id)],
      );
      const stored = rows[0]?.description_html.toLowerCase() ?? '';
      expect(stored.startsWith('<p>hi</p>')).toBe(true);
      for (const marker of ['<script', 'onerror', 'javascript:', '<iframe', '<img', '<svg']) {
        expect(stored).not.toContain(marker);
      }
    }
  });

  it('have unique handles, free again once the product is deleted', async () => {
    const first = await create({ title: 'Lamp', handle: 'desk-lamp' });
    const taken = await harness.call('POST', path(), {
      cookie: merchant.cookie,
      body: { title: 'Lamp', handle: 'Desk-Lamp' },
    });
    expect(taken.status).toBe(409);

    const deleted = await harness.call('DELETE', path(`/${first.id}`), {
      cookie: merchant.cookie,
      headers: ifMatch(first.version),
    });
    expect(deleted.status, deleted.text).toBe(204);
    const gone = await harness.call('GET', path(`/${first.id}`), { cookie: merchant.cookie });
    expect(gone.status).toBe(404);
    expect((await eventsOf(first.id)).at(-1)?.type).toBe('product.deleted');

    const again = await create({ title: 'Lamp', handle: 'desk-lamp' });
    expect(again.handle).toBe('desk-lamp');
  });

  it('race for a handle without a server error', async () => {
    const created = await Promise.all(
      [1, 2, 3].map(() =>
        harness.call('POST', path(), {
          cookie: merchant.cookie,
          body: { title: 'Race', handle: 'race' },
        }),
      ),
    );
    expect(created.map(({ status }) => status).sort()).toEqual([201, 409, 409]);

    const [a, b] = await Promise.all([
      create({ title: 'Runner A' }),
      create({ title: 'Runner B' }),
    ]);
    const renamed = await Promise.all([
      patch(a, { handle: 'finish-line' }),
      patch(b, { handle: 'finish-line' }),
    ]);
    expect(renamed.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it('are duplicated as drafts without SKUs, under a free handle', async () => {
    const image = await readyImage();
    const original = await create({
      title: 'Desk Chair',
      status: 'active',
      options: [{ name: 'Color', values: ['Black'] }],
      variants: [{ optionValues: ['Black'], sku: 'CH-B', price: { amount: 9900 }, mediaId: image }],
      media: [image],
    });

    const reply = await harness.call('POST', path(`/${original.id}/duplicate`), {
      cookie: merchant.cookie,
      body: {},
    });
    expect(reply.status, reply.text).toBe(201);
    expect(reply.body).toMatchObject({
      title: 'Desk Chair',
      handle: 'desk-chair-2',
      status: 'draft',
      variants: [{ title: 'Black', sku: null, price: { amount: 9900 }, mediaId: image }],
      media: [{ id: image, position: 1 }],
    });
  });

  it('let go of an image deleted from the library, once the merchant confirms', async () => {
    const image = await readyImage();
    const product = await create({
      title: 'Poster',
      variants: [{ mediaId: image }],
      media: [image],
    });
    const mediaPath = `/admin/v1/stores/${merchant.storeId}/media/${image}`;

    const inUse = await harness.call('DELETE', mediaPath, {
      cookie: merchant.cookie,
      headers: ifMatch(1),
    });
    expect(inUse.status).toBe(409);
    expect(inUse.text).toContain('"uses":1');

    const confirmed = await harness.call('DELETE', `${mediaPath}?confirm=true`, {
      cookie: merchant.cookie,
      headers: ifMatch(1),
    });
    expect(confirmed.status, confirmed.text).toBe(204);

    const after = await harness.call('GET', path(`/${product.id}`), { cookie: merchant.cookie });
    expect(after.body).toMatchObject({ version: 2, media: [], variants: [{ mediaId: null }] });
    expect((await eventsOf(product.id)).at(-1)?.type).toBe('product.updated');
    const { rows } = await system.query<{ count: number }>(
      'select count(*)::int as count from tenant.product_media where media_id = $1',
      [uuidOf('media', image)],
    );
    expect(rows[0]?.count).toBe(0);
  });

  it('are listed with filters, search, sorting and cursor pages', async () => {
    const shop = await harness.merchantWithStore('catalog-list');
    const list = (query: string) =>
      harness.call('GET', `/admin/v1/stores/${shop.storeId}/products?${query}`, {
        cookie: shop.cookie,
      });
    const make = (body: Record<string, unknown>) =>
      harness.call('POST', `/admin/v1/stores/${shop.storeId}/products`, {
        cookie: shop.cookie,
        body,
      });
    for (const [title, vendor, tags, sku] of [
      ['Linen Shirt', 'Acme', ['summer'], 'LS-1'],
      ['Wool 100% Scarf', 'acme', ['winter'], 'WS_1'],
      ['Linen Trousers', 'Other', ['summer'], 'LT-1'],
    ] as const) {
      expect((await make({ title, vendor, tags, variants: [{ sku }] })).status).toBe(201);
    }
    const titles = async (query: string) => {
      const reply = await list(query);
      expect(reply.status, reply.text).toBe(200);
      return (reply.body as unknown as { data: { title: string }[] }).data.map(
        ({ title }) => title,
      );
    };

    expect(await titles('sort=title')).toEqual([
      'Linen Shirt',
      'Linen Trousers',
      'Wool 100% Scarf',
    ]);
    expect(await titles('q=linen&sort=title')).toEqual(['Linen Shirt', 'Linen Trousers']);
    // `%` and `_` are searched as themselves.
    expect(await titles('q=100%25')).toEqual(['Wool 100% Scarf']);
    expect(await titles('q=ws_')).toEqual(['Wool 100% Scarf']);
    // `_` would match the `-` of LS-1.
    expect(await titles('q=ls_1')).toEqual([]);
    expect(await titles('vendor=ACME&sort=-title')).toEqual(['Wool 100% Scarf', 'Linen Shirt']);
    expect(await titles('tag=summer&status=draft&sort=title')).toEqual([
      'Linen Shirt',
      'Linen Trousers',
    ]);

    const first = await list('limit=2&sort=title&expand=variants');
    const page = first.body as unknown as {
      data: { variantCount: number; variants: unknown[] }[];
      page: { nextCursor: string | null };
    };
    expect(page.data).toHaveLength(2);
    expect(page.data[0]).toMatchObject({
      variantCount: 1,
      priceRange: { min: { amount: 0 }, max: { amount: 0 } },
      variants: [{ title: 'Default' }],
    });
    expect(page.page.nextCursor).not.toBeNull();
    expect(
      await titles(`limit=2&sort=title&cursor=${encodeURIComponent(page.page.nextCursor ?? '')}`),
    ).toEqual(['Wool 100% Scarf']);
  });
});
