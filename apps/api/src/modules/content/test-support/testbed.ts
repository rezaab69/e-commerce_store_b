// In-memory adapters of the menu ports, for the use-case unit tests (testing strategy §7). Locks,
// constraints, the outbox and row-level security are proven by the integration tests against
// PostgreSQL.
import { createUuidV7Generator, type ManualClock, manualClock, type Uuid } from '@sb/core';

import { MenuUseCases, ShownMenus } from '../application/menus.ts';
import type {
  MenuEventKind,
  MenuListQuery,
  MenuRecord,
  MenuReference,
  MenuRepository,
  MenuState,
  MenuSummaryRecord,
} from '../application/ports.ts';
import { countMenuItems, type MenuItemRow, menuTree } from '../domain/menus.ts';

interface StoredMenu extends MenuState {
  readonly id: Uuid;
  readonly rows: readonly MenuItemRow[];
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

class InMemoryMenus implements MenuRepository {
  readonly rows = new Map<Uuid, StoredMenu>();
  /** Handles another request takes between a use case's check and its write. */
  readonly takenOnWrite = new Set<string>();
  /** What another request does between a use case's read and its write; runs once. */
  meanwhile: (() => void) | null = null;

  #raceOnce(): void {
    const race = this.meanwhile;
    this.meanwhile = null;
    race?.();
  }

  #record(menu: StoredMenu): MenuRecord {
    const { rows, ...rest } = menu;
    return { ...rest, items: menuTree(rows) };
  }

  #taken(handle: string, except: Uuid | null): boolean {
    if (this.takenOnWrite.delete(handle)) return true;
    return [...this.rows.values()].some((row) => row.handle === handle && row.id !== except);
  }

  list({ limit, after }: MenuListQuery): Promise<readonly MenuSummaryRecord[]> {
    const ordered = [...this.rows.values()]
      .toSorted((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
      .filter(
        (row) =>
          after === null ||
          row.title.localeCompare(after.title) > 0 ||
          (row.title === after.title && row.id > after.id),
      )
      .slice(0, limit);
    return Promise.resolve(
      ordered.map((row) => ({
        id: row.id,
        handle: row.handle,
        title: row.title,
        itemCount: countMenuItems(menuTree(row.rows)),
        version: row.version,
        updatedAt: row.updatedAt,
      })),
    );
  }

  find(reference: MenuReference): Promise<MenuRecord | null> {
    const found = [...this.rows.values()].find((row) =>
      'id' in reference ? row.id === reference.id : row.handle === reference.handle,
    );
    return Promise.resolve(found === undefined ? null : this.#record(found));
  }

  lockCreation(): Promise<void> {
    return Promise.resolve();
  }

  count(): Promise<number> {
    return Promise.resolve(this.rows.size);
  }

  handlesLike(base: string): Promise<readonly string[]> {
    return Promise.resolve(
      [...this.rows.values()]
        .map(({ handle }) => handle)
        .filter((handle) => handle === base || handle.startsWith(`${base}-`)),
    );
  }

  insert(
    id: Uuid,
    state: MenuState,
    items: readonly MenuItemRow[],
    now: Date,
  ): Promise<'saved' | 'handle_taken'> {
    if (this.#taken(state.handle, null)) return Promise.resolve('handle_taken');
    this.rows.set(id, { ...state, id, rows: items, version: 1, createdAt: now, updatedAt: now });
    return Promise.resolve('saved');
  }

  replace(
    id: Uuid,
    expectedVersion: number,
    state: MenuState,
    items: readonly MenuItemRow[],
    now: Date,
  ): Promise<'saved' | 'version_conflict' | 'handle_taken'> {
    this.#raceOnce();
    const current = this.rows.get(id);
    if (current?.version !== expectedVersion) return Promise.resolve('version_conflict');
    if (this.#taken(state.handle, id)) return Promise.resolve('handle_taken');
    this.rows.set(id, {
      ...current,
      ...state,
      rows: items,
      version: current.version + 1,
      updatedAt: now,
    });
    return Promise.resolve('saved');
  }

  delete(id: Uuid, expectedVersion: number): Promise<boolean> {
    this.#raceOnce();
    if (this.rows.get(id)?.version !== expectedVersion) return Promise.resolve(false);
    return Promise.resolve(this.rows.delete(id));
  }
}

interface RecordedMenuEvent {
  readonly kind: MenuEventKind;
  readonly id: Uuid;
  readonly handle: string;
}

export interface MenuTestbed {
  readonly clock: ManualClock;
  readonly menus: InMemoryMenus;
  readonly events: RecordedMenuEvent[];
  readonly useCases: MenuUseCases;
  readonly shown: ShownMenus;
}

export function createMenuTestbed(): MenuTestbed {
  const clock = manualClock(new Date('2026-12-01T10:00:00.000Z'));
  const menus = new InMemoryMenus();
  const events: RecordedMenuEvent[] = [];
  const deps = {
    clock,
    ids: createUuidV7Generator({ clock }),
    menus: () => menus,
    events: {
      record: (kind: MenuEventKind, menu: { readonly id: Uuid; readonly handle: string }) => {
        events.push({ kind, id: menu.id, handle: menu.handle });
        return Promise.resolve();
      },
    },
  };
  return {
    clock,
    menus,
    events,
    useCases: new MenuUseCases(deps),
    shown: new ShownMenus(deps.menus),
  };
}
