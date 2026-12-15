// Navigation menus in the Admin API (API design §10.2; CNT-001): a store's menus, each a tree of
// items up to three levels deep, each item a title and a link. A menu is one versioned resource:
// `PUT` replaces its title, handle and every item at once, with `If-Match`. Shoppers see a change
// at once: the Storefront API reads menus live, and `menu.updated` drops what was cached.
import { z } from 'zod';

import { HANDLE_PATTERN, ProductId } from './catalog.ts';
import { CollectionId } from './collections.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Menus'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const MenuId = typeIdSchema('menu');
export const MenuItemId = typeIdSchema('menuItem');
export const PageId = typeIdSchema('page');
export const BlogId = typeIdSchema('blog');

/** How deep items nest: a top-level item, its children and theirs (CNT-001). */
export const MENU_DEPTH_MAX = 3;
/** The most items of one menu, at every level together (NFR-SCAL-06). */
export const MENU_ITEMS_MAX = 200;
/** The most menus of one store. */
export const MENUS_MAX = 50;
export const MENU_TITLE_MAX_LENGTH = 120;
export const MENU_HANDLE_MAX_LENGTH = 100;
export const MENU_ITEM_TITLE_MAX_LENGTH = 255;
/** As the theme SDK's `link` setting: storefront §4. */
export const MENU_LINK_URL_MAX_LENGTH = 2_048;

/** The handles of the menus every store receives when it is provisioned. */
export const DEFAULT_MENU_HANDLES = ['main-menu', 'footer'] as const;

/** Links to a fixed page of the store: the home page, search, and the list of collections. */
export const MENU_FIXED_LINKS = ['home', 'search', 'collections'] as const;

/** A store path, or an `http`, `https`, `mailto` or `tel` address: the `link` setting's rule. */
export function isMenuLinkAddress(url: string): boolean {
  if (url.length > MENU_LINK_URL_MAX_LENGTH) return false;
  if (url.startsWith('/')) return !url.startsWith('//') && !url.includes('\\');
  if (!URL.canParse(url)) return false;
  return ['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(url).protocol);
}

export const MenuHandle = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(MENU_HANDLE_MAX_LENGTH)
  .regex(HANDLE_PATTERN)
  .meta({
    description:
      'Lowercase letters and digits of any script, in words joined by single hyphens. Unique ' +
      'among the store’s menus; themes find `main-menu` and `footer` by it.',
  });

export const MenuLink = z
  .discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('url'),
      url: z
        .string()
        .trim()
        .min(1)
        .max(MENU_LINK_URL_MAX_LENGTH)
        .refine(isMenuLinkAddress, { error: 'Not a store path or a web, email or phone link.' }),
    }),
    z.strictObject({ type: z.enum(MENU_FIXED_LINKS) }),
    z.strictObject({ type: z.literal('product'), id: ProductId }),
    z.strictObject({ type: z.literal('collection'), id: CollectionId }),
    z.strictObject({ type: z.literal('page'), id: PageId }),
    z.strictObject({ type: z.literal('blog'), id: BlogId }),
  ])
  .meta({
    id: 'MenuLink',
    description:
      'Where an item goes, the shape of the theme SDK’s `link` setting: an address (a store path ' +
      'such as `/collections`, or an `http`, `https`, `mailto` or `tel` address), a fixed page ' +
      '(`home`, `search`, `collections`), or a product, collection, page or blog by identifier. ' +
      'Shoppers do not see an item whose resource they cannot see.',
  });

export type MenuLink = z.output<typeof MenuLink>;

const ItemTitle = z.string().trim().min(1).max(MENU_ITEM_TITLE_MAX_LENGTH);

export interface MenuItemInput {
  title: string;
  link: MenuLink;
  items?: MenuItemInput[] | undefined;
}

export const MenuItemInput: z.ZodType<MenuItemInput> = z
  .strictObject({
    title: ItemTitle,
    link: MenuLink,
    get items() {
      return z.array(MenuItemInput).optional();
    },
  })
  .meta({
    id: 'MenuItemInput',
    description: `An item with its children, at most ${String(MENU_DEPTH_MAX)} levels in all.`,
  });

export interface MenuItem {
  id: string;
  title: string;
  link: MenuLink;
  items: MenuItem[];
}

export const MenuItem: z.ZodType<MenuItem> = z
  .object({
    id: MenuItemId,
    title: z.string(),
    link: MenuLink,
    get items() {
      return z.array(MenuItem);
    },
  })
  .meta({ id: 'MenuItem' });

export const Menu = z
  .object({
    id: MenuId,
    handle: z.string(),
    title: z.string(),
    items: z.array(MenuItem).meta({ description: 'The top-level items, in order.' }),
    version: z.int().positive(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .meta({ id: 'Menu', description: 'A navigation menu (CNT-001).' });

export const MenuSummary = z
  .object({
    id: MenuId,
    handle: z.string(),
    title: z.string(),
    itemCount: z.int().min(0).meta({ description: 'Its items at every level.' }),
    version: z.int().positive(),
    updatedAt: Timestamp,
  })
  .meta({ id: 'MenuSummary' });

export const MenuList = listOf(MenuSummary).meta({ id: 'MenuList' });

const items = z.array(MenuItemInput).meta({
  description:
    `Every top-level item in order, each with its children; at most ` +
    `${String(MENU_ITEMS_MAX)} items in all and ${String(MENU_DEPTH_MAX)} levels.`,
});

export const CreateMenuRequest = z
  .strictObject({
    title: z.string().trim().min(1).max(MENU_TITLE_MAX_LENGTH),
    handle: MenuHandle.optional().meta({ description: 'Made from the title when omitted.' }),
    items: items.default([]),
  })
  .meta({ id: 'CreateMenuRequest' });

export const ReplaceMenuRequest = z
  .strictObject({
    title: z.string().trim().min(1).max(MENU_TITLE_MAX_LENGTH),
    handle: MenuHandle,
    items,
  })
  .meta({ id: 'ReplaceMenuRequest', description: 'The whole menu: its items are replaced.' });

const storeParams = z.object({ storeId: StoreId });
const menuParams = storeParams.extend({ menuId: MenuId });

const MENUS_PATH = '/admin/v1/stores/{storeId}/menus';
const ONE_MENU_PATH = `${MENUS_PATH}/{menuId}`;

export const listMenus = defineRoute({
  operationId: 'listMenus',
  surface: 'admin',
  method: 'GET',
  path: MENUS_PATH,
  summary: 'List menus',
  description: 'The store’s menus by title.',
  tags,
  permission: 'content:read',
  params: storeParams,
  query: z.object({ ...pageQuery }),
  responses: { 200: MenuList, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const createMenu = defineRoute({
  operationId: 'createMenu',
  surface: 'admin',
  method: 'POST',
  path: MENUS_PATH,
  summary: 'Create a menu',
  description:
    `A taken \`handle\` answers 409, and so does a store’s ${String(MENUS_MAX + 1)}th menu. ` +
    'Items deeper than three levels, or too many, answer 422 with their path.',
  tags,
  permission: 'content:write',
  audit: 'menu.created',
  params: storeParams,
  body: CreateMenuRequest,
  responses: {
    201: Menu,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const getMenu = defineRoute({
  operationId: 'getMenu',
  surface: 'admin',
  method: 'GET',
  path: ONE_MENU_PATH,
  summary: 'Get a menu',
  tags,
  permission: 'content:read',
  versioned: true,
  params: menuParams,
  responses: { 200: Menu, 401: Problem, 403: Problem, 404: Problem },
});

export const replaceMenu = defineRoute({
  operationId: 'replaceMenu',
  surface: 'admin',
  method: 'PUT',
  path: ONE_MENU_PATH,
  summary: 'Replace a menu',
  description:
    'Needs `If-Match`. Replaces the title, the handle and every item; items get new identifiers. ' +
    'A taken `handle` answers 409; items deeper than three levels, or too many, 422.',
  tags,
  permission: 'content:write',
  audit: 'menu.updated',
  versioned: true,
  params: menuParams,
  body: ReplaceMenuRequest,
  responses: {
    200: Menu,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    412: versionConflictOf(Menu),
    422: Problem,
  },
});

export const deleteMenu = defineRoute({
  operationId: 'deleteMenu',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_MENU_PATH,
  summary: 'Delete a menu',
  description:
    'Needs `If-Match`. A theme setting that names it then shows nothing, or the theme’s own ' +
    'fallback.',
  tags,
  permission: 'content:write',
  audit: 'menu.deleted',
  versioned: true,
  params: menuParams,
  responses: {
    204: null,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(Menu),
  },
});

export const MENU_ROUTES = Object.freeze([listMenus, createMenu, getMenu, replaceMenu, deleteMenu]);
