import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { ShownMenu, ShownMenuItem } from '../../content/index.ts';
import { StorefrontMenus } from './storefront-menus.ts';

const LAMP = '0193b6d4-0000-7000-8000-000000000001' as Uuid;
const DRAFT = '0193b6d4-0000-7000-8000-000000000002' as Uuid;
const LIGHTING = '0193b6d4-0000-7000-8000-000000000003' as Uuid;
const HIDDEN = '0193b6d4-0000-7000-8000-000000000004' as Uuid;
const PAGE = '0193b6d4-0000-7000-8000-000000000005' as Uuid;
const HIDDEN_PAGE = '0193b6d4-0000-7000-8000-000000000006' as Uuid;
const NEWS = '0193b6d4-0000-7000-8000-000000000007' as Uuid;

/** One page and one blog that shoppers see. */
const CONTENT = {
  pages: (ids: readonly Uuid[]) =>
    Promise.resolve(ids.includes(PAGE) ? [{ id: PAGE, handle: 'about-us' } as never] : []),
  blogs: () => Promise.resolve([{ id: NEWS, handle: 'news' } as never]),
};

let next = 100;
function node(
  title: string,
  link: ShownMenuItem['link'],
  items: ShownMenuItem[] = [],
): ShownMenuItem {
  next += 1;
  return { id: `0193b6d4-0000-7000-8000-000000000${String(next)}` as Uuid, title, link, items };
}

const MENU: ShownMenu = {
  id: '0193b6d4-0000-7000-8000-0000000000aa' as Uuid,
  handle: 'main-menu',
  title: 'Main menu',
  version: 3,
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  updatedAt: new Date('2026-12-01T10:00:00.000Z'),
  items: [
    node('Home', { type: 'home' }),
    node('Shop', { type: 'collections' }, [
      node('Lighting', { type: 'collection', id: LIGHTING }, [
        node('Lamp', { type: 'product', id: LAMP }),
        node('Draft', { type: 'product', id: DRAFT }),
      ]),
      node('Hidden', { type: 'collection', id: HIDDEN }, [
        node('Under hidden', { type: 'search' }),
      ]),
    ]),
    node('About', { type: 'page', id: PAGE }),
    node('Unwritten', { type: 'page', id: HIDDEN_PAGE }),
    node('News', { type: 'blog', id: NEWS }),
    node('Blog', { type: 'url', url: 'https://blog.example.com' }),
    node('Search', { type: 'search' }),
  ],
};

function reads(menu: ShownMenu | null = MENU) {
  const asked: unknown[] = [];
  const menus = new StorefrontMenus({
    inStore: (_context, fn) => fn(),
    menus: {
      menu: (reference) => {
        asked.push(reference);
        return Promise.resolve(menu);
      },
    },
    content: CONTENT,
    catalog: {
      productsByIds: (ids) =>
        Promise.resolve(ids.includes(LAMP) ? [{ id: LAMP, handle: 'oak-lamp' }] : []),
      collectionsByIds: (ids) =>
        Promise.resolve(ids.includes(LIGHTING) ? [{ id: LIGHTING, handle: 'lighting' }] : []),
    },
  });
  return { menus, asked };
}

// Verified boundary: the reads never look at the context; they pass it to `inStore`.
const CONTEXT = {} as Parameters<StorefrontMenus['menu']>[0];

describe('a menu as shoppers see it', () => {
  it('resolves every link to where it goes, and leaves out what shoppers cannot see', async () => {
    const shown = await reads().menus.menu(CONTEXT, { handle: 'main-menu' });

    expect(shown?.items).toEqual([
      { title: 'Home', href: '/', items: [] },
      {
        title: 'Shop',
        href: '/collections',
        items: [
          {
            title: 'Lighting',
            href: '/collections/lighting',
            items: [{ title: 'Lamp', href: '/products/oak-lamp', items: [] }],
          },
        ],
      },
      { title: 'About', href: '/pages/about-us', items: [] },
      { title: 'News', href: '/blogs/news', items: [] },
      { title: 'Blog', href: 'https://blog.example.com', items: [] },
      { title: 'Search', href: '/search', items: [] },
    ]);
  });

  it('names everything it links to in its tags, shown or not', async () => {
    const shown = await reads().menus.menu(CONTEXT, { handle: 'main-menu' });

    expect(shown?.products.toSorted()).toEqual([LAMP, DRAFT].toSorted());
    expect(shown?.collections.toSorted()).toEqual([LIGHTING, HIDDEN].toSorted());
    expect(shown?.pages).toEqual([PAGE, HIDDEN_PAGE]);
    expect(shown?.blogs).toEqual([NEWS]);
  });

  it('encodes handles in the paths', async () => {
    const menu: ShownMenu = { ...MENU, items: [node('Lamp', { type: 'product', id: LAMP })] };
    const shown = await new StorefrontMenus({
      inStore: (_context, fn) => fn(),
      menus: { menu: () => Promise.resolve(menu) },
      content: CONTENT,
      catalog: {
        productsByIds: () => Promise.resolve([{ id: LAMP, handle: 'lampe-größe' }]),
        collectionsByIds: () => Promise.resolve([]),
      },
    }).menu(CONTEXT, { id: menu.id });

    expect(shown?.items[0]?.href).toBe('/products/lampe-gr%C3%B6%C3%9Fe');
  });

  it('is null when the store has no such menu', async () => {
    expect(await reads(null).menus.menu(CONTEXT, { handle: 'nope' })).toBeNull();
  });
});
