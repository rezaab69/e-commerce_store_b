// Collections end to end (P2-WP4 Verify): HTTP into the API and the worker with PostgreSQL and
// Valkey in containers. Manual collections through the Admin API; automated ones matched by the
// worker from product, stock and collection events, within five seconds of the change; the
// operator's rebuild. Tables are read as the system role to see the outbox and the audit log.
import { randomUUID } from 'node:crypto';

import { etagOf } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, systemClock, type Uuid } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { DATABASE } from '../../runtime/tokens.ts';
import { CollectionRebuilder } from '../../system/collection-rebuild.ts';

const services = inject('testServices');

/** The Verify step's bound: membership follows a product change within this. */
const MEMBERSHIP_WITHIN_MS = 5_000;

let harness: Harness;
let system: Pool;
let merchant: Merchant;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: services.database.system });
  merchant = await harness.merchantWithStore('collections');
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

function path(suffix: string): string {
  return `/admin/v1/stores/${merchant.storeId}${suffix}`;
}

type Body = Record<string, unknown>;

async function call(
  method: string,
  suffix: string,
  options: { body?: unknown; version?: number } = {},
) {
  return harness.call(method, path(suffix), {
    cookie: merchant.cookie,
    ...(options.body === undefined ? {} : { body: options.body }),
    ...(options.version === undefined ? {} : { headers: { 'if-match': etagOf(options.version) } }),
  });
}

async function createCollection(body: Body): Promise<Body> {
  const created = await call('POST', '/collections', { body });
  expect(created.status, created.text).toBe(201);
  return created.body;
}

async function createProduct(body: Body): Promise<Body> {
  const created = await call('POST', '/products', { body });
  expect(created.status, created.text).toBe(201);
  return created.body;
}

/** The titles of a collection's products, in its order, every page read. */
async function productTitles(collectionId: unknown, limit = 50): Promise<string[]> {
  const titles: string[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor !== null) query.set('cursor', cursor);
    const page = await call(
      'GET',
      `/collections/${String(collectionId)}/products?${query.toString()}`,
    );
    expect(page.status, page.text).toBe(200);
    titles.push(...(page.body.data as { title: string }[]).map(({ title }) => title));
    cursor = (page.body.page as { nextCursor: string | null }).nextCursor;
  } while (cursor !== null);
  return titles;
}

/** Waits until `check` holds, for at most `within` ms; how long it took. */
async function eventually(check: () => Promise<boolean>, within: number): Promise<number> {
  const started = performance.now();
  for (;;) {
    if (await check()) return performance.now() - started;
    if (performance.now() - started > within) {
      throw new Error(`Not within ${String(within)} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function productUuid(typeId: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.product, typeId);
  if (!decoded.ok) throw new Error(`Not a product: ${typeId}`);
  return decoded.value;
}

async function holds(collectionId: unknown, titles: readonly string[]): Promise<boolean> {
  return (await productTitles(collectionId)).sort().join('|') === [...titles].sort().join('|');
}

describe('collections in the Admin API (CAT-004)', () => {
  it('are created, read, listed, updated and deleted, at the version read', async () => {
    const created = await createCollection({
      title: 'Desk lamps',
      descriptionHtml: '<p>Bright</p><script>alert(1)</script>',
      seo: { title: 'Desk lamps for every desk' },
    });
    expect(created).toMatchObject({
      title: 'Desk lamps',
      handle: 'desk-lamps',
      descriptionHtml: '<p>Bright</p>',
      kind: 'manual',
      rules: [],
      rulesMatch: 'all',
      sortOrder: 'manual',
      image: null,
      seo: { title: 'Desk lamps for every desk', description: null },
      published: false,
      publishedAt: null,
      productsCount: 0,
      membershipPending: false,
      version: 1,
    });
    expect(String(created.id)).toMatch(/^col_/u);
    const twin = await createCollection({ title: 'Desk Lamps' });
    expect(twin.handle).toBe('desk-lamps-2');
    const taken = await call('POST', '/collections', {
      body: { title: 'X', handle: 'DESK-LAMPS' },
    });
    expect(taken.status, taken.text).toBe(409);

    const read = await call('GET', `/collections/${String(created.id)}`);
    expect(read.status).toBe(200);
    expect(read.headers.get('etag')).toBe(etagOf(1));

    const updated = await call('PATCH', `/collections/${String(created.id)}`, {
      body: { published: true, sortOrder: 'title_asc' },
      version: 1,
    });
    expect(updated.status, updated.text).toBe(200);
    expect(updated.body).toMatchObject({ published: true, sortOrder: 'title_asc', version: 2 });
    const stale = await call('PATCH', `/collections/${String(created.id)}`, {
      body: { title: 'Lost' },
      version: 1,
    });
    expect(stale.status).toBe(412);
    expect(stale.text).toContain('"version":2');

    const listed = await call('GET', '/collections?sort=title&q=desk');
    expect((listed.body.data as { handle: string }[]).map(({ handle }) => handle)).toEqual([
      'desk-lamps',
      'desk-lamps-2',
    ]);
    const firstPage = await call('GET', '/collections?sort=title&q=desk&limit=1');
    const cursor = (firstPage.body.page as { nextCursor: string }).nextCursor;
    const secondPage = await call('GET', `/collections?sort=title&q=desk&limit=1&cursor=${cursor}`);
    expect((secondPage.body.data as { handle: string }[]).map(({ handle }) => handle)).toEqual([
      'desk-lamps-2',
    ]);

    expect((await call('DELETE', `/collections/${String(twin.id)}`, { version: 1 })).status).toBe(
      204,
    );
    expect((await call('GET', `/collections/${String(twin.id)}`)).status).toBe(404);
  });

  it('refuse rules on a manual collection and an automated one without them', async () => {
    const manual = await call('POST', '/collections', {
      body: { title: 'M', rules: [{ field: 'tag', relation: 'equals', value: 'x' }] },
    });
    const automated = await call('POST', '/collections', {
      body: { title: 'A', kind: 'automated' },
    });
    expect([manual.status, automated.status]).toEqual([422, 422]);
  });

  it('hold the products a merchant picks, in their order or a sort order', async () => {
    const [a, b, c] = [
      await createProduct({ title: 'Beta lamp', variants: [{ price: { amount: 300 } }] }),
      await createProduct({ title: 'Alpha lamp', variants: [{ price: { amount: 100 } }] }),
      await createProduct({ title: 'Gamma lamp', variants: [{ price: { amount: 200 } }] }),
    ];
    const collection = await createCollection({ title: `Picks ${randomUUID()}` });
    const id = String(collection.id);

    const set = await call('PUT', `/collections/${id}/products`, {
      body: { productIds: [c.id, a.id, b.id] },
      version: 1,
    });
    expect(set.status, set.text).toBe(200);
    expect(set.body).toMatchObject({ productsCount: 3, version: 2 });
    expect(await productTitles(id, 2)).toEqual(['Gamma lamp', 'Beta lamp', 'Alpha lamp']);

    const sorted: Record<string, string[]> = {};
    let version = 2;
    for (const sortOrder of [
      'title_asc',
      'title_desc',
      'price_asc',
      'price_desc',
      'created_desc',
    ]) {
      const changed = await call('PATCH', `/collections/${id}`, { body: { sortOrder }, version });
      expect(changed.status, changed.text).toBe(200);
      version += 1;
      sorted[sortOrder] = await productTitles(id, 2);
    }
    expect(sorted).toEqual({
      title_asc: ['Alpha lamp', 'Beta lamp', 'Gamma lamp'],
      title_desc: ['Gamma lamp', 'Beta lamp', 'Alpha lamp'],
      price_asc: ['Alpha lamp', 'Gamma lamp', 'Beta lamp'],
      price_desc: ['Beta lamp', 'Gamma lamp', 'Alpha lamp'],
      created_desc: ['Gamma lamp', 'Alpha lamp', 'Beta lamp'],
    });

    const filtered = await call('GET', `/products?collectionId=${id}&sort=title`);
    expect((filtered.body.data as { title: string }[]).map(({ title }) => title)).toEqual([
      'Alpha lamp',
      'Beta lamp',
      'Gamma lamp',
    ]);

    const unknown = await call('PUT', `/collections/${id}/products`, {
      body: { productIds: [a.id, `prod_${'0'.repeat(26)}`] },
      version,
    });
    expect(unknown.status, unknown.text).toBe(422);
  });

  it('lose a product when it is deleted, manual and automated alike', async () => {
    const tag = `gone-${randomUUID()}`;
    const doomed = await createProduct({ title: 'Doomed lamp', tags: [tag] });
    const manual = await createCollection({ title: `Manual ${tag}` });
    await call('PUT', `/collections/${String(manual.id)}/products`, {
      body: { productIds: [doomed.id] },
      version: 1,
    });
    const automated = await createCollection({
      title: `Auto ${tag}`,
      kind: 'automated',
      rules: [{ field: 'tag', relation: 'equals', value: tag }],
    });
    await eventually(() => holds(automated.id, ['Doomed lamp']), MEMBERSHIP_WITHIN_MS);

    const deleted = await call('DELETE', `/products/${String(doomed.id)}`, {
      version: Number(doomed.version),
    });
    expect(deleted.status).toBe(204);
    // Reads leave deleted products out at once; the worker removes the rows.
    expect(await productTitles(manual.id)).toEqual([]);
    await eventually(async () => {
      const { rows } = await system.query(
        'select 1 from tenant.collection_products where product_id = $1',
        [productUuid(String(doomed.id))],
      );
      return rows.length === 0;
    }, MEMBERSHIP_WITHIN_MS);
  });

  it('refuse picked products on an automated collection', async () => {
    const automated = await createCollection({
      title: `Auto ${randomUUID()}`,
      kind: 'automated',
      rules: [{ field: 'title', relation: 'contains', value: 'nothing-matches-this' }],
    });
    const refused = await call('PUT', `/collections/${String(automated.id)}/products`, {
      body: { productIds: [] },
      version: 1,
    });
    expect(refused.status, refused.text).toBe(409);
  });
});

describe('automated collections (CAT-005, P2-WP4 Verify)', () => {
  it('reflect a product change within five seconds', async () => {
    const tag = `summer-${randomUUID()}`;
    const collection = await createCollection({
      title: `Summer ${tag}`,
      kind: 'automated',
      rules: [
        { field: 'tag', relation: 'equals', value: tag },
        { field: 'price', relation: 'less_than', value: 1_000 },
      ],
    });
    expect(collection).toMatchObject({ sortOrder: 'created_desc' });

    const lamp = await createProduct({
      title: 'Beach lamp',
      tags: [tag.toUpperCase()],
      variants: [{ price: { amount: 500 } }],
    });
    const joined = await eventually(
      () => holds(collection.id, ['Beach lamp']),
      MEMBERSHIP_WITHIN_MS,
    );

    const retagged = await call('PATCH', `/products/${String(lamp.id)}`, {
      body: { tags: ['winter'] },
      version: Number(lamp.version),
    });
    expect(retagged.status, retagged.text).toBe(200);
    const left = await eventually(() => holds(collection.id, []), MEMBERSHIP_WITHIN_MS);

    // The measurement, for the checklist's results.
    process.stdout.write(
      `collection membership followed product changes in ${joined.toFixed(0)} ms and ${left.toFixed(0)} ms\n`,
    );
    const read = await call('GET', `/collections/${String(collection.id)}`);
    expect(read.body).toMatchObject({ membershipPending: false, productsCount: 0 });
  });

  it('follow stock: a variant counted in joins a collection of products in stock', async () => {
    const vendor = `Stocked ${randomUUID()}`;
    const collection = await createCollection({
      title: `In stock ${vendor}`,
      kind: 'automated',
      rules: [
        { field: 'vendor', relation: 'equals', value: vendor },
        { field: 'stock', relation: 'greater_than', value: 0 },
      ],
    });
    const lamp = await createProduct({ title: 'Stocked lamp', vendor });
    // Matching saw no stock: tracked variants start at zero.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await productTitles(collection.id)).toEqual([]);

    const [variant] = lamp.variants as { id: string }[];
    const adjusted = await call('POST', '/inventory/adjustments', {
      body: { reason: 'received', changes: [{ variantId: variant?.id, onHand: 3 }] },
    });
    expect(adjusted.status, adjusted.text).toBe(200);
    await eventually(() => holds(collection.id, ['Stocked lamp']), MEMBERSHIP_WITHIN_MS);
  });

  it('are matched again when their rules change, and when an operator rebuilds them', async () => {
    const [first, second] = [`first-${randomUUID()}`, `second-${randomUUID()}`];
    await createProduct({ title: 'First lamp', tags: [first] });
    await createProduct({ title: 'Second lamp', tags: [second] });
    const collection = await createCollection({
      title: `Changing ${first}`,
      kind: 'automated',
      rules: [{ field: 'tag', relation: 'equals', value: first }],
    });
    const id = String(collection.id);
    await eventually(() => holds(id, ['First lamp']), MEMBERSHIP_WITHIN_MS);

    const changed = await call('PATCH', `/collections/${id}`, {
      body: { rules: [{ field: 'tag', relation: 'equals', value: second }] },
      version: 1,
    });
    expect(changed.status, changed.text).toBe(200);
    expect(changed.body).toMatchObject({ membershipPending: true });
    await eventually(() => holds(id, ['Second lamp']), MEMBERSHIP_WITHIN_MS);

    // Memberships lost behind the platform's back: the operator's rebuild restores them.
    await system.query(
      "delete from tenant.collection_products where store_id = $1 and source = 'rule'",
      [merchant.storeUuid],
    );
    const database = harness.api.get<RuntimeDatabase>(DATABASE, { strict: false });
    const queued = await new CollectionRebuilder(database, systemClock).rebuild({
      storeId: merchant.storeUuid,
      operator: 'ops@example.com',
    });
    expect(queued).toBeGreaterThanOrEqual(1);
    await eventually(() => holds(id, ['Second lamp']), MEMBERSHIP_WITHIN_MS);

    const { rows } = await system.query<{ summary: Body }>(
      `select summary from platform.audit_logs
        where action = 'collections.rebuild_requested' and store_id = $1`,
      [merchant.storeUuid],
    );
    expect(rows).toEqual([{ summary: { collections: queued, operator: 'ops@example.com' } }]);
  });
});

describe('the rule builder’s live count (P2.6.3)', () => {
  it('counts the products rules match now, with stock, and refuses rules that are not', async () => {
    const vendor = `Preview ${randomUUID()}`;
    const lamp = await createProduct({ title: 'Preview lamp', vendor });
    await createProduct({ title: 'Preview shade', vendor, tags: ['shade'] });
    const count = async (rules: unknown, rulesMatch = 'all') => {
      const query = new URLSearchParams({ rules: JSON.stringify(rules), rulesMatch });
      const answer = await call('GET', `/collections/rule-matches?${query.toString()}`);
      expect(answer.status, answer.text).toBe(200);
      return answer.body.count;
    };
    const byVendor = { field: 'vendor', relation: 'equals', value: vendor };
    const inStock = { field: 'stock', relation: 'greater_than', value: 0 };

    expect(await count([byVendor])).toBe(2);
    expect(await count([byVendor, { field: 'tag', relation: 'equals', value: 'SHADE' }])).toBe(1);
    expect(await count([byVendor, inStock])).toBe(0);
    const [variant] = lamp.variants as { id: string }[];
    const adjusted = await call('POST', '/inventory/adjustments', {
      body: { reason: 'received', changes: [{ variantId: variant?.id, onHand: 1 }] },
    });
    expect(adjusted.status, adjusted.text).toBe(200);
    expect(await count([byVendor, inStock])).toBe(1);

    for (const rules of ['[{"field":"colour"}]', 'not json']) {
      const refused = await call(
        'GET',
        `/collections/rule-matches?${new URLSearchParams({ rules }).toString()}`,
      );
      expect(refused.status, refused.text).toBe(422);
    }
  });
});

describe('collection events (API design §11)', () => {
  it('announce creation, changes and deletion in the outbox', async () => {
    const collection = await createCollection({ title: `Announced ${randomUUID()}` });
    const id = String(collection.id);
    await call('PATCH', `/collections/${id}`, { body: { published: true }, version: 1 });
    await call('DELETE', `/collections/${id}`, { version: 2 });

    const { rows } = await system.query<{ type: string; payload: Body; actor_type: string }>(
      `select type, payload, actor_type from platform.outbox_events
        where store_id = $1 and payload->>'collectionId' = $2 order by id`,
      [merchant.storeUuid, id],
    );
    const payload = { collectionId: id, handle: collection.handle, kind: 'manual' };
    expect(rows).toEqual([
      { type: 'collection.created', payload, actor_type: 'user' },
      { type: 'collection.updated', payload, actor_type: 'user' },
      { type: 'collection.deleted', payload, actor_type: 'user' },
    ]);
  });
});
