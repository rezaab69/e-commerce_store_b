// `tenant.menus` and `tenant.menu_items` (data model §8), in the open unit of work of a store. A
// menu's items are written and read together: a replacement deletes them and inserts the new
// ones in the same transaction as the menu's new version.
import type { Uuid } from '@sb/core';
import { menuItems, menus } from '@sb/db';
import { and, asc, count, eq, gt, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  MenuListQuery,
  MenuRecord,
  MenuReference,
  MenuRepository,
  MenuState,
  MenuSummaryRecord,
} from '../application/ports.ts';
import type { MenuItemRow, MenuLink } from '../domain/menus.ts';
import { menuTree } from '../domain/menus.ts';

const HANDLE_KEY = 'menus_store_id_handle_key';

/** Whether `error` (or what it wraps) violates the unique key `constraint`. */
function violates(error: unknown, constraint: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current instanceof Error; depth += 1) {
    if (
      'code' in current &&
      current.code === '23505' &&
      'constraint' in current &&
      current.constraint === constraint
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

type ItemRow = typeof menuItems.$inferSelect;

function linkOf(row: ItemRow): MenuLink {
  switch (row.linkType) {
    case 'url':
      return { type: 'url', url: row.url ?? '' };
    case 'home':
    case 'search':
    case 'collections':
      return { type: row.linkType };
    case 'product':
    case 'collection':
    case 'page':
    case 'blog':
      // Verified boundary: the check constraint keeps `link_id` set for resource links.
      return { type: row.linkType, id: row.linkId as Uuid };
  }
}

function itemOf(row: ItemRow): MenuItemRow {
  // Verified boundary: identifiers are the UUIDs the database holds.
  return {
    id: row.id as Uuid,
    parentId: row.parentId as Uuid | null,
    position: row.position,
    title: row.title,
    link: linkOf(row),
  };
}

export class PostgresMenuRepository extends TenantRepository implements MenuRepository {
  async list({ limit, after }: MenuListQuery): Promise<readonly MenuSummaryRecord[]> {
    const itemCount = this.tx
      .select({ menuId: menuItems.menuId, count: count().as('count') })
      .from(menuItems)
      .where(this.ofStore(menuItems.storeId))
      .groupBy(menuItems.menuId)
      .as('item_count');
    const rows = await this.tx
      .select({
        id: menus.id,
        handle: menus.handle,
        title: menus.title,
        version: menus.version,
        updatedAt: menus.updatedAt,
        itemCount: sql<number>`coalesce(${itemCount.count}, 0)::int`,
      })
      .from(menus)
      .leftJoin(itemCount, eq(itemCount.menuId, menus.id))
      .where(
        and(
          this.ofStore(menus.storeId),
          after === null
            ? undefined
            : or(
                gt(menus.title, after.title),
                and(eq(menus.title, after.title), gt(menus.id, after.id)),
              ),
        ),
      )
      .orderBy(asc(menus.title), asc(menus.id))
      .limit(limit);
    // Verified boundary: identifiers are the UUIDs the database holds.
    return rows.map((row) => ({ ...row, id: row.id as Uuid }));
  }

  async find(reference: MenuReference): Promise<MenuRecord | null> {
    const [menu] = await this.tx
      .select()
      .from(menus)
      .where(
        and(
          this.ofStore(menus.storeId),
          'id' in reference ? eq(menus.id, reference.id) : eq(menus.handle, reference.handle),
        ),
      );
    if (menu === undefined) return null;
    const items = await this.tx
      .select()
      .from(menuItems)
      .where(and(this.ofStore(menuItems.storeId), eq(menuItems.menuId, menu.id)))
      .orderBy(asc(menuItems.position));
    return {
      // Verified boundary: identifiers are the UUIDs the database holds.
      id: menu.id as Uuid,
      handle: menu.handle,
      title: menu.title,
      version: menu.version,
      createdAt: menu.createdAt,
      updatedAt: menu.updatedAt,
      items: menuTree(items.map(itemOf)),
    };
  }

  async lockCreation(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`menus:${this.storeId}`}, 0))`,
    );
  }

  async count(): Promise<number> {
    const [row] = await this.tx
      .select({ count: count() })
      .from(menus)
      .where(this.ofStore(menus.storeId));
    return row?.count ?? 0;
  }

  async handlesLike(base: string): Promise<readonly string[]> {
    const escaped = base.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
    const rows = await this.tx
      .select({ handle: menus.handle })
      .from(menus)
      .where(
        and(
          this.ofStore(menus.storeId),
          or(eq(menus.handle, base), sql`${menus.handle} like ${`${escaped}-%`}`),
        ),
      );
    return rows.map(({ handle }) => handle);
  }

  async #insertItems(menuId: Uuid, items: readonly MenuItemRow[]): Promise<void> {
    if (items.length === 0) return;
    // Parents come before their children, so one statement satisfies the parent key.
    await this.tx.insert(menuItems).values(
      items.map((item) => ({
        id: item.id,
        storeId: this.storeId,
        menuId,
        parentId: item.parentId,
        position: item.position,
        title: item.title,
        linkType: item.link.type,
        linkId: 'id' in item.link ? item.link.id : null,
        url: item.link.type === 'url' ? item.link.url : null,
      })),
    );
  }

  async insert(
    id: Uuid,
    state: MenuState,
    items: readonly MenuItemRow[],
    now: Date,
  ): Promise<'saved' | 'handle_taken'> {
    const inserted = await this.tx
      .insert(menus)
      .values({
        id,
        storeId: this.storeId,
        handle: state.handle,
        title: state.title,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      // Another menu took the handle meanwhile: the only unique key a new row can meet.
      .onConflictDoNothing()
      .returning({ id: menus.id });
    if (inserted.length === 0) return 'handle_taken';
    await this.#insertItems(id, items);
    return 'saved';
  }

  async replace(
    id: Uuid,
    expectedVersion: number,
    state: MenuState,
    items: readonly MenuItemRow[],
    now: Date,
  ): Promise<'saved' | 'version_conflict' | 'handle_taken'> {
    try {
      // In a savepoint: a handle another menu took meanwhile fails this statement alone.
      const updated = await this.tx.transaction((savepoint) =>
        savepoint
          .update(menus)
          .set({
            handle: state.handle,
            title: state.title,
            version: sql`${menus.version} + 1`,
            updatedAt: now,
          })
          .where(
            and(this.ofStore(menus.storeId), eq(menus.id, id), eq(menus.version, expectedVersion)),
          )
          .returning({ id: menus.id }),
      );
      if (updated.length === 0) return 'version_conflict';
    } catch (error) {
      if (violates(error, HANDLE_KEY)) return 'handle_taken';
      throw error;
    }
    // The menu's row is locked by the update until the unit ends: no one else replaces its items.
    await this.tx
      .delete(menuItems)
      .where(and(this.ofStore(menuItems.storeId), eq(menuItems.menuId, id)));
    await this.#insertItems(id, items);
    return 'saved';
  }

  async delete(id: Uuid, expectedVersion: number): Promise<boolean> {
    // Its items go with it (`on delete cascade`).
    const deleted = await this.tx
      .delete(menus)
      .where(and(this.ofStore(menus.storeId), eq(menus.id, id), eq(menus.version, expectedVersion)))
      .returning({ id: menus.id });
    return deleted.length > 0;
  }
}

/** A repository of the open unit's store, per use; outside a unit of work it throws. */
export function menuRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => MenuRepository {
  return () => new PostgresMenuRepository(units.scope);
}
