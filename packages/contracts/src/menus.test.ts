import { describe, expect, it } from 'vitest';

import { menuCreated, menuDeleted, menuUpdated } from './events/catalog.ts';
import { EVENT_CATALOG } from './events/index.ts';
import {
  CreateMenuRequest,
  isMenuLinkAddress,
  MENU_ROUTES,
  MenuLink,
  ReplaceMenuRequest,
} from './menus.ts';
import { requiresIfMatch } from './route.ts';
import { ROUTE_CONTRACTS } from './routes.ts';
import { getStorefrontMenu, StorefrontMenu } from './storefront.ts';

const PRODUCT = 'prod_01m9dj39pqe16r03hdsakkpr6p';
const COLLECTION = 'col_01m9dj39pqe16r03hdsakkpr6p';

describe('the menu routes (API design §10.2)', () => {
  it('are registered, behind the content permissions, with If-Match on changes', () => {
    const base = '/admin/v1/stores/{storeId}/menus';
    expect(MENU_ROUTES.map(({ method, path, permission }) => [method, path, permission])).toEqual([
      ['GET', base, 'content:read'],
      ['POST', base, 'content:write'],
      ['GET', `${base}/{menuId}`, 'content:read'],
      ['PUT', `${base}/{menuId}`, 'content:write'],
      ['DELETE', `${base}/{menuId}`, 'content:write'],
    ]);
    expect(MENU_ROUTES.map(requiresIfMatch)).toEqual([false, false, false, true, true]);
    for (const route of [...MENU_ROUTES, getStorefrontMenu]) {
      expect(ROUTE_CONTRACTS).toContain(route);
    }
  });

  it('record menu.created, menu.updated and menu.deleted', () => {
    expect([menuCreated, menuUpdated, menuDeleted].map(({ type }) => type)).toEqual([
      'menu.created',
      'menu.updated',
      'menu.deleted',
    ]);
    for (const event of [menuCreated, menuUpdated, menuDeleted]) {
      expect(EVENT_CATALOG).toContain(event);
    }
  });
});

describe('a menu link', () => {
  it.each([
    [{ type: 'url', url: '/collections/lamps' }],
    [{ type: 'url', url: 'https://example.com/about' }],
    [{ type: 'url', url: 'mailto:hello@example.com' }],
    [{ type: 'url', url: 'tel:+4930123456' }],
    [{ type: 'home' }],
    [{ type: 'search' }],
    [{ type: 'collections' }],
    [{ type: 'product', id: PRODUCT }],
    [{ type: 'collection', id: COLLECTION }],
  ])('accepts %j', (link) => {
    expect(MenuLink.safeParse(link).success).toBe(true);
  });

  it.each([
    [{ type: 'url', url: 'javascript:alert(1)' }],
    [{ type: 'url', url: '//evil.example.com' }],
    [{ type: 'url', url: '/\\evil.example.com' }],
    [{ type: 'url', url: 'ftp://example.com' }],
    [{ type: 'url', url: `/${'a'.repeat(2_048)}` }],
    [{ type: 'product', id: COLLECTION }],
    [{ type: 'collection', id: 'lamps' }],
    [{ type: 'home', id: PRODUCT }],
    [{ type: 'policy' }],
  ])('refuses %j', (link) => {
    expect(MenuLink.safeParse(link).success).toBe(false);
  });

  it('allows the same addresses as the theme SDK’s link setting', () => {
    expect(isMenuLinkAddress('/')).toBe(true);
    expect(isMenuLinkAddress('data:text/html,hi')).toBe(false);
  });
});

describe('a menu request', () => {
  it('nests items and makes a handle optional on creation', () => {
    const parsed = CreateMenuRequest.parse({
      title: ' Main menu ',
      items: [
        {
          title: 'Shop',
          link: { type: 'collections' },
          items: [{ title: 'Lamps', link: { type: 'collection', id: COLLECTION } }],
        },
      ],
    });

    expect(parsed.title).toBe('Main menu');
    expect(parsed.handle).toBeUndefined();
    expect(parsed.items[0]?.items?.[0]?.title).toBe('Lamps');
    expect(CreateMenuRequest.parse({ title: 'Empty' }).items).toEqual([]);
  });

  it('lowercases the handle and refuses unknown fields and empty titles', () => {
    expect(ReplaceMenuRequest.parse({ title: 'x', handle: 'Main-Menu', items: [] }).handle).toBe(
      'main-menu',
    );
    expect(
      ReplaceMenuRequest.safeParse({ title: 'x', handle: 'main menu', items: [] }).success,
    ).toBe(false);
    expect(
      CreateMenuRequest.safeParse({
        title: 'x',
        items: [{ title: ' ', link: { type: 'home' } }],
      }).success,
    ).toBe(false);
    expect(
      CreateMenuRequest.safeParse({
        title: 'x',
        items: [{ title: 'Home', link: { type: 'home' }, url: '/' }],
      }).success,
    ).toBe(false);
  });
});

describe('a storefront menu', () => {
  it('has resolved addresses at every level', () => {
    expect(
      StorefrontMenu.parse({
        id: 'menu_01m9dj39pqe16r03hdsakkpr6p',
        handle: 'main-menu',
        title: 'Main menu',
        items: [
          {
            title: 'Shop',
            href: '/collections',
            items: [{ title: 'Lamps', href: '/collections/lamps', items: [] }],
          },
        ],
      }).items[0]?.items[0]?.href,
    ).toBe('/collections/lamps');
  });
});
