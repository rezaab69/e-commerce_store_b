// Menus between the Admin API's bodies and the domain (API design §10.2): TypeIDs in the
// requests and answers, UUIDs inside. Pure, so a unit test covers every kind of link.
import type {
  getMenu,
  MenuItemInput,
  MenuLink as ContractMenuLink,
  RouteReplyBody,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

import type { MenuRecord } from '../application/ports.ts';
import type { MenuItemNode, MenuLink, StoredMenuItem } from '../domain/menus.ts';

type MenuBody = RouteReplyBody<typeof getMenu, 200>;
type MenuItemBody = MenuBody['items'][number];

const PREFIXES = {
  product: ID_PREFIXES.product,
  collection: ID_PREFIXES.collection,
  page: ID_PREFIXES.page,
  blog: ID_PREFIXES.blog,
} as const;

/** A link as the domain keeps it; the contract checked each identifier's prefix. */
function linkOfRequest(link: ContractMenuLink): MenuLink {
  switch (link.type) {
    case 'url':
    case 'home':
    case 'search':
    case 'collections':
      return link;
    case 'product':
    case 'collection':
    case 'page':
    case 'blog': {
      const decoded = decodeTypeId(PREFIXES[link.type], link.id);
      // Verified boundary: the contract's TypeID schema admits only identifiers of this kind.
      return { type: link.type, id: (decoded.ok ? decoded.value : link.id) as Uuid };
    }
  }
}

export function itemsOfRequest(items: readonly MenuItemInput[]): MenuItemNode[] {
  return items.map((item) => ({
    title: item.title,
    link: linkOfRequest(item.link),
    items: itemsOfRequest(item.items ?? []),
  }));
}

function linkBody(link: MenuLink): ContractMenuLink {
  switch (link.type) {
    case 'url':
    case 'home':
    case 'search':
    case 'collections':
      return { ...link };
    case 'product':
      return { type: 'product', id: encodeTypeId(PREFIXES.product, link.id) };
    case 'collection':
      return { type: 'collection', id: encodeTypeId(PREFIXES.collection, link.id) };
    case 'page':
      return { type: 'page', id: encodeTypeId(PREFIXES.page, link.id) };
    case 'blog':
      return { type: 'blog', id: encodeTypeId(PREFIXES.blog, link.id) };
  }
}

function itemBody(item: StoredMenuItem): MenuItemBody {
  return {
    id: encodeTypeId(ID_PREFIXES.menuItem, item.id),
    title: item.title,
    link: linkBody(item.link),
    items: item.items.map(itemBody),
  };
}

export function menuBody(menu: MenuRecord): MenuBody {
  return {
    id: encodeTypeId(ID_PREFIXES.menu, menu.id),
    handle: menu.handle,
    title: menu.title,
    items: menu.items.map(itemBody),
    version: menu.version,
    createdAt: menu.createdAt.toISOString(),
    updatedAt: menu.updatedAt.toISOString(),
  };
}
