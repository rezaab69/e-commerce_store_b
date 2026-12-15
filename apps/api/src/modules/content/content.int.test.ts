// Menus end to end (P3-WP6): HTTP into the API with PostgreSQL and Valkey in containers. The
// Admin API creates, replaces and deletes menus at their versions; the Storefront API answers them
// with their links resolved, leaving out what shoppers cannot see. Tables are read as the system
// role to see what was stored: items and the outbox.
import { etagOf, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';

const { database } = inject('testServices');

type Body = Record<string, unknown>;

let harness: Harness;
let system: Pool;
let merchant: Merchant;
let other: Merchant;
let key: string;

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

const shop = (path: string, headers: Record<string, string> = {}) =>
  harness.call('GET', `/storefront/v1${path}`, {
    headers: { [PUBLISHABLE_KEY_HEADER]: key, ...headers },
  });

async function outbox(type: string): Promise<Record<string, unknown>[]> {
  return (
    await system.query<Record<string, unknown>>(
      `select type, payload as data from platform.outbox_events where store_id = $1 and type = $2 order by occurred_at, id`,
      [merchant.storeUuid, type],
    )
  ).rows;
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  merchant = await harness.merchantWithStore('menus');
  other = await harness.merchantWithStore('menus-rival');
  key = String((await create(merchant, '/publishable-keys', { name: 'Shop' })).key);
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

describe('the default menus (P3.6.1)', () => {
  it('are created with every store', async () => {
    const list = await admin(merchant, 'GET', '/menus');

    expect(list.status, list.text).toBe(200);
    expect(
      (list.body.data as Body[]).map(({ handle, title, itemCount }) => [handle, title, itemCount]),
    ).toEqual([
      ['footer', 'Footer menu', 1],
      ['main-menu', 'Main menu', 2],
    ]);
    expect((await outbox('menu.created')).map(({ data }) => (data as Body).handle)).toEqual([
      'main-menu',
      'footer',
    ]);
  });

  it('answer the Storefront API by handle, resolved', async () => {
    const reply = await shop('/menus/main-menu');

    expect(reply.status, reply.text).toBe(200);
    expect(reply.body).toMatchObject({
      handle: 'main-menu',
      items: [
        { title: 'Home', href: '/', items: [] },
        { title: 'Catalog', href: '/collections', items: [] },
      ],
    });
    expect(reply.headers.get('x-cache-tags')).toContain(`menu:${String(reply.body.id)}`);
  });
});

describe('a menu (CNT-001)', () => {
  let lamp: Body;
  let draft: Body;
  let lighting: Body;

  beforeAll(async () => {
    lamp = await create(merchant, '/products', { title: 'Oak lamp', status: 'active' });
    draft = await create(merchant, '/products', { title: 'Secret lamp', status: 'draft' });
    lighting = await create(merchant, '/collections', {
      title: 'Lighting',
      kind: 'manual',
      published: true,
    });
  });

  it('nests three levels, is replaced at its version, and shows shoppers what they may see', async () => {
    const menu = await create(merchant, '/menus', {
      title: 'Shop by room',
      items: [
        {
          title: 'Rooms',
          link: { type: 'collections' },
          items: [
            {
              title: 'Lighting',
              link: { type: 'collection', id: lighting.id },
              items: [
                { title: 'Oak lamp', link: { type: 'product', id: lamp.id } },
                { title: 'Secret', link: { type: 'product', id: draft.id } },
              ],
            },
          ],
        },
        { title: 'Journal', link: { type: 'url', url: 'https://journal.example.com' } },
      ],
    });
    expect(menu).toMatchObject({ handle: 'shop-by-room', version: 1 });

    const shown = await shop('/menus/shop-by-room');
    expect(shown.status, shown.text).toBe(200);
    expect(shown.body.items).toEqual([
      {
        title: 'Rooms',
        href: '/collections',
        items: [
          {
            title: 'Lighting',
            href: '/collections/lighting',
            items: [{ title: 'Oak lamp', href: '/products/oak-lamp', items: [] }],
          },
        ],
      },
      { title: 'Journal', href: 'https://journal.example.com', items: [] },
    ]);
    const tags = String(shown.headers.get('x-cache-tags'));
    expect(tags).toContain(`product:${String(draft.id)}`);
    expect(tags).toContain(`collection:${String(lighting.id)}`);

    const stale = await admin(merchant, 'PUT', `/menus/${String(menu.id)}`, {
      version: 2,
      body: { title: 'x', handle: 'x', items: [] },
    });
    expect(stale.status, stale.text).toBe(412);

    const replaced = await admin(merchant, 'PUT', `/menus/${String(menu.id)}`, {
      version: 1,
      body: {
        title: 'Rooms',
        handle: 'rooms',
        items: [{ title: 'Search', link: { type: 'search' } }],
      },
    });
    expect(replaced.status, replaced.text).toBe(200);
    expect(replaced.body).toMatchObject({ handle: 'rooms', version: 2 });
    expect((await shop('/menus/shop-by-room')).status).toBe(404);
    expect((await shop(`/menus/${String(menu.id)}`)).body.items).toEqual([
      { title: 'Search', href: '/search', items: [] },
    ]);
    const items = await system.query(
      `select count(*)::int as count from tenant.menu_items where store_id = $1 and menu_id = (
         select id from tenant.menus where store_id = $1 and handle = 'rooms')`,
      [merchant.storeUuid],
    );
    expect(items.rows[0]).toEqual({ count: 1 });
    expect((await outbox('menu.updated')).at(-1)?.data).toMatchObject({ handle: 'rooms' });

    const deleted = await admin(merchant, 'DELETE', `/menus/${String(menu.id)}`, { version: 2 });
    expect(deleted.status, deleted.text).toBe(204);
    expect((await admin(merchant, 'GET', `/menus/${String(menu.id)}`)).status).toBe(404);
    expect((await outbox('menu.deleted')).at(-1)?.data).toMatchObject({ handle: 'rooms' });
  });

  it('refuses a fourth level and a taken handle, by path', async () => {
    const deep = await admin(merchant, 'POST', '/menus', {
      body: {
        title: 'Deep',
        items: [
          {
            title: 'A',
            link: { type: 'home' },
            items: [
              {
                title: 'B',
                link: { type: 'home' },
                items: [
                  {
                    title: 'C',
                    link: { type: 'home' },
                    items: [{ title: 'D', link: { type: 'home' } }],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(deep.status, deep.text).toBe(422);
    expect(deep.text).toContain('items[0].items[0].items[0].items');

    const taken = await admin(merchant, 'POST', '/menus', {
      body: { title: 'Another footer', handle: 'footer' },
    });
    expect(taken.status, taken.text).toBe(409);

    const unsafe = await admin(merchant, 'POST', '/menus', {
      body: {
        title: 'Bad',
        items: [{ title: 'X', link: { type: 'url', url: 'javascript:alert(1)' } }],
      },
    });
    expect(unsafe.status, unsafe.text).toBe(422);
  });

  it('stays in its store', async () => {
    const [mine] = (await admin(merchant, 'GET', '/menus')).body.data as Body[];

    expect((await admin(other, 'GET', `/menus/${String(mine?.id)}`)).status).toBe(404);
    const theirs = (await admin(other, 'GET', '/menus')).body.data as Body[];
    expect(theirs.map(({ id }) => id)).not.toContain(mine?.id);
  });
});
