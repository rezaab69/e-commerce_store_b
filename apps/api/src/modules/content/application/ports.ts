// The ports of the content module's menus: the store's menus, read and written in the open unit
// of work, and their events.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { MenuItemRow, StoredMenuItem } from '../domain/menus.ts';

/** A menu's own fields. */
export interface MenuState {
  readonly handle: string;
  readonly title: string;
}

export interface MenuRecord extends MenuState {
  readonly id: Uuid;
  readonly items: readonly StoredMenuItem[];
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface MenuSummaryRecord extends MenuState {
  readonly id: Uuid;
  readonly itemCount: number;
  readonly version: number;
  readonly updatedAt: Date;
}

export interface MenuListQuery {
  /** Rows to fetch: the page and one more. */
  readonly limit: number;
  /** The last menu of the previous page, in the order of titles. */
  readonly after: { readonly title: string; readonly id: Uuid } | null;
}

/** A menu as `find` names it: by identifier or by handle. */
export type MenuReference = { readonly id: Uuid } | { readonly handle: string };

export interface MenuRepository {
  list(query: MenuListQuery): Promise<readonly MenuSummaryRecord[]>;
  find(reference: MenuReference): Promise<MenuRecord | null>;
  /** Serializes the store's creations of menus until the unit ends, for the count. */
  lockCreation(): Promise<void>;
  count(): Promise<number>;
  /** Handles equal to `base` or starting with `base-`. */
  handlesLike(base: string): Promise<readonly string[]>;
  insert(
    id: Uuid,
    state: MenuState,
    items: readonly MenuItemRow[],
    now: Date,
  ): Promise<'saved' | 'handle_taken'>;
  /** Replaces the menu and every item, at the version the caller read. */
  replace(
    id: Uuid,
    expectedVersion: number,
    state: MenuState,
    items: readonly MenuItemRow[],
    now: Date,
  ): Promise<'saved' | 'version_conflict' | 'handle_taken'>;
  delete(id: Uuid, expectedVersion: number): Promise<boolean>;
}

export type MenuEventKind = 'created' | 'updated' | 'deleted';

export interface MenuEvents {
  record(
    kind: MenuEventKind,
    menu: { readonly id: Uuid; readonly handle: string },
    occurredAt: Date,
  ): Promise<void>;
}

export interface MenuDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The repository of the open unit's store. */
  readonly menus: () => MenuRepository;
  readonly events: MenuEvents;
}
