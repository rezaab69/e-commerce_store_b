// The menu use cases (CNT-001; API design §10.2). They run in the store's unit of work, which the
// tenant interceptor opened after checking `content:read` or `content:write`. A menu is one
// versioned resource: a change replaces its title, handle and every item, and records
// `menu.updated` in the same unit, which tells the storefront's caches to drop it.
import {
  type AppError,
  appError,
  handleFromTitle,
  nextFreeHandle,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { flattenMenu, MENUS_MAX, type MenuItemNode, menuIssues } from '../domain/menus.ts';
import type {
  MenuDependencies,
  MenuListQuery,
  MenuRecord,
  MenuReference,
  MenuState,
  MenuSummaryRecord,
} from './ports.ts';

const MENU_NOT_FOUND = notFoundError('Menu');

/** The handle rules of menus: the contracts' `MENU_HANDLE_MAX_LENGTH`, and `menu` for a title without words. */
const HANDLE_RULES = { maxLength: 100, fallback: 'menu' };

/** How often a generated handle is tried again when another menu took it meanwhile. */
const HANDLE_ATTEMPTS = 5;

/** The menus a store receives when it is provisioned; the merchant renames or deletes them. */
export const DEFAULT_MENUS: readonly (MenuState & { readonly items: readonly MenuItemNode[] })[] = [
  {
    handle: 'main-menu',
    title: 'Main menu',
    items: [
      { title: 'Home', link: { type: 'home' }, items: [] },
      { title: 'Catalog', link: { type: 'collections' }, items: [] },
    ],
  },
  {
    handle: 'footer',
    title: 'Footer menu',
    items: [{ title: 'Search', link: { type: 'search' }, items: [] }],
  },
];

export type MenuChange =
  | { readonly kind: 'changed'; readonly menu: MenuRecord }
  | { readonly kind: 'conflict'; readonly current: MenuRecord };

export type MenuDeletion =
  { readonly kind: 'deleted' } | { readonly kind: 'conflict'; readonly current: MenuRecord };

export interface MenuInput {
  readonly title: string;
  readonly items: readonly MenuItemNode[];
}

function handleTaken(): AppError {
  return appError('conflict', 'Another menu has this handle.', {
    issues: [{ path: 'handle', code: 'taken', message: 'Another menu has this handle.' }],
  });
}

const TOO_MANY = appError(
  'conflict',
  `A store has at most ${String(MENUS_MAX)} menus. Delete one first.`,
);

export class MenuUseCases {
  readonly #deps: MenuDependencies;

  constructor(deps: MenuDependencies) {
    this.#deps = deps;
  }

  list(query: MenuListQuery): Promise<readonly MenuSummaryRecord[]> {
    return this.#deps.menus().list(query);
  }

  async get(id: Uuid): Promise<Result<MenuRecord, AppError>> {
    const menu = await this.#deps.menus().find({ id });
    return menu === null ? { ok: false, error: MENU_NOT_FOUND } : ok(menu);
  }

  /** Behind `content:write`. Without a handle, one is made from the title. */
  async create(
    input: MenuInput & { readonly handle?: string },
  ): Promise<Result<MenuRecord, AppError>> {
    const issues = menuIssues(input.items);
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    const repository = this.#deps.menus();
    await repository.lockCreation();
    if ((await repository.count()) >= MENUS_MAX) return { ok: false, error: TOO_MANY };
    const now = this.#deps.clock.now();
    const id = this.#deps.ids.next();
    const rows = flattenMenu(input.items, () => this.#deps.ids.next());
    for (let attempt = 0; attempt < HANDLE_ATTEMPTS; attempt += 1) {
      let handle = input.handle;
      if (handle === undefined) {
        const base = handleFromTitle(input.title, HANDLE_RULES);
        handle = nextFreeHandle(base, await repository.handlesLike(base), HANDLE_RULES);
      }
      const outcome = await repository.insert(id, { handle, title: input.title }, rows, now);
      if (outcome === 'saved') {
        await this.#deps.events.record('created', { id, handle }, now);
        return this.get(id);
      }
      if (input.handle !== undefined) break;
    }
    return { ok: false, error: handleTaken() };
  }

  /** Behind `content:write`, at the version the caller read (API design §6.2). */
  async replace(
    id: Uuid,
    expectedVersion: number,
    input: MenuInput & { readonly handle: string },
  ): Promise<Result<MenuChange, AppError>> {
    const repository = this.#deps.menus();
    const current = await repository.find({ id });
    if (current === null) return { ok: false, error: MENU_NOT_FOUND };
    if (current.version !== expectedVersion) return ok({ kind: 'conflict', current });
    const issues = menuIssues(input.items);
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    const now = this.#deps.clock.now();
    const rows = flattenMenu(input.items, () => this.#deps.ids.next());
    const outcome = await repository.replace(
      id,
      expectedVersion,
      { handle: input.handle, title: input.title },
      rows,
      now,
    );
    if (outcome === 'handle_taken') return { ok: false, error: handleTaken() };
    if (outcome === 'version_conflict') return this.#conflict(id);
    await this.#deps.events.record('updated', { id, handle: input.handle }, now);
    // A rename makes the old handle's answers stale too: tags are by identifier, so one event does.
    const menu = await this.get(id);
    return menu.ok ? ok({ kind: 'changed', menu: menu.value }) : menu;
  }

  /** Behind `content:write`. */
  async delete(id: Uuid, expectedVersion: number): Promise<Result<MenuDeletion, AppError>> {
    const repository = this.#deps.menus();
    const current = await repository.find({ id });
    if (current === null) return { ok: false, error: MENU_NOT_FOUND };
    if (current.version === expectedVersion && (await repository.delete(id, expectedVersion))) {
      await this.#deps.events.record('deleted', current, this.#deps.clock.now());
      return ok({ kind: 'deleted' });
    }
    const latest = current.version === expectedVersion ? await repository.find({ id }) : current;
    return latest === null
      ? { ok: false, error: MENU_NOT_FOUND }
      : ok({ kind: 'conflict', current: latest });
  }

  /**
   * Provisioning (P3.6.1): `main-menu` and `footer`, unless the store has a menu with that handle.
   * Idempotent, as every provisioning step is.
   */
  async provisionDefaults(): Promise<void> {
    const repository = this.#deps.menus();
    const now = this.#deps.clock.now();
    for (const menu of DEFAULT_MENUS) {
      if ((await repository.find({ handle: menu.handle })) !== null) continue;
      const id = this.#deps.ids.next();
      const rows = flattenMenu(menu.items, () => this.#deps.ids.next());
      const state = { handle: menu.handle, title: menu.title };
      const outcome = await repository.insert(id, state, rows, now);
      // Not saved: a concurrent run of this step created it meanwhile.
      if (outcome === 'saved')
        await this.#deps.events.record('created', { id, handle: menu.handle }, now);
    }
  }

  async #conflict(id: Uuid): Promise<Result<MenuChange, AppError>> {
    const latest = await this.#deps.menus().find({ id });
    return latest === null
      ? { ok: false, error: MENU_NOT_FOUND }
      : ok({ kind: 'conflict', current: latest });
  }
}

/** Menus as shoppers' storefronts read them (P3-WP6), in the open unit of the store. */
export class ShownMenus {
  readonly #menus: MenuDependencies['menus'];

  constructor(menus: MenuDependencies['menus']) {
    this.#menus = menus;
  }

  /** A menu by identifier or handle (a handle compared lowercase). */
  menu(reference: MenuReference): Promise<MenuRecord | null> {
    return this.#menus().find(
      'handle' in reference ? { handle: reference.handle.toLowerCase() } : reference,
    );
  }
}
