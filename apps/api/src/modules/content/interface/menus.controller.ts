// Menus in the Admin API (API design §10.2; CNT-001). The tenant interceptor admits the caller to
// the store, checks `content:read` or `content:write` and opens the store's unit of work (P1.3.1,
// P1.4.2); `If-Match` arrives as `expectedVersion` (API design §6.2).
import { Controller, Inject } from '@nestjs/common';
import {
  createMenu,
  deleteMenu,
  getMenu,
  listMenus,
  type MenuItemInput,
  type MenuLink as ContractMenuLink,
  replaceMenu,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { MenuUseCases } from '../application/menus.ts';
import type { MenuRecord } from '../application/ports.ts';
import type { MenuItemNode, MenuLink, StoredMenuItem } from '../domain/menus.ts';
import { MENU_USE_CASES } from '../content.tokens.ts';

type MenuBody = RouteReplyBody<typeof getMenu, 200>;
type MenuItemBody = MenuBody['items'][number];

const LIST_POSITION = z.tuple([z.string(), z.uuid()]);
const LIST_SORT = 'title:asc';

const PREFIXES = {
  product: ID_PREFIXES.product,
  collection: ID_PREFIXES.collection,
  page: ID_PREFIXES.page,
  blog: ID_PREFIXES.blog,
} as const;

/** The UUID of a menu's TypeID the contract has checked; one of another kind is not found. */
function menuUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.menu, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Menu'));
  return decoded.value;
}

/** A link as the domain keeps it; the contract checked each identifier's prefix. */
export function linkOfRequest(link: ContractMenuLink): MenuLink {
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

function itemsOfRequest(items: readonly MenuItemInput[]): MenuItemNode[] {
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

function menuBody(menu: MenuRecord): MenuBody {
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

@Controller()
export class MenusController {
  readonly #useCases: MenuUseCases;

  constructor(@Inject(MENU_USE_CASES) useCases: MenuUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(listMenus)
  async listMenus(
    @ContractInput() { query }: RouteInput<typeof listMenus>,
  ): Promise<RouteReplyBody<typeof listMenus, 200>> {
    const after = orProblem(decodeCursor(query.cursor, LIST_SORT, LIST_POSITION));
    const menus = await this.#useCases.list({
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after: after === null ? null : { title: after[0], id: after[1] as Uuid },
    });
    const listed = pageOf(menus, query.limit, LIST_SORT, (menu) => [menu.title, menu.id]);
    return {
      data: listed.data.map((menu) => ({
        id: encodeTypeId(ID_PREFIXES.menu, menu.id),
        handle: menu.handle,
        title: menu.title,
        itemCount: menu.itemCount,
        version: menu.version,
        updatedAt: menu.updatedAt.toISOString(),
      })),
      page: listed.page,
    };
  }

  @Endpoint(createMenu)
  async createMenu(@ContractInput() { body }: RouteInput<typeof createMenu>): Promise<MenuBody> {
    const menu = orProblem(
      await this.#useCases.create({
        title: body.title,
        ...(body.handle === undefined ? {} : { handle: body.handle }),
        items: itemsOfRequest(body.items),
      }),
    );
    noteAudit({ title: menu.title, handle: menu.handle });
    return menuBody(menu);
  }

  @Endpoint(getMenu)
  async getMenu(@ContractInput() { params }: RouteInput<typeof getMenu>): Promise<MenuBody> {
    return menuBody(orProblem(await this.#useCases.get(menuUuid(params.menuId))));
  }

  @Endpoint(replaceMenu)
  async replaceMenu(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof replaceMenu>,
  ): Promise<MenuBody> {
    const outcome = orProblem(
      await this.#useCases.replace(menuUuid(params.menuId), expectedVersion, {
        title: body.title,
        handle: body.handle,
        items: itemsOfRequest(body.items),
      }),
    );
    if (outcome.kind === 'conflict') versionConflict(menuBody(outcome.current));
    noteAudit({ title: outcome.menu.title, handle: outcome.menu.handle });
    return menuBody(outcome.menu);
  }

  @Endpoint(deleteMenu)
  async deleteMenu(
    @ContractInput() { params, expectedVersion }: RouteInput<typeof deleteMenu>,
  ): Promise<void> {
    const outcome = orProblem(
      await this.#useCases.delete(menuUuid(params.menuId), expectedVersion),
    );
    if (outcome.kind === 'conflict') versionConflict(menuBody(outcome.current));
  }
}
