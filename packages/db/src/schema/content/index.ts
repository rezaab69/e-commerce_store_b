// Tables of the content module (data model §8): navigation menus and their items (CNT-001), and
// the store's policies (CNT-005). Pages, blogs and redirects join them in P5. Every reference between a store's rows is
// composite with `store_id` (data model §1.3). A link to a product, collection, page or blog names
// it by identifier without a foreign key: those rows belong to other modules, and a dangling link
// is left out when the menu is shown (storefront §5, rule 3). Timestamps have no database default:
// the writer sets them from its injected clock.
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';

export const MENU_LINK_TYPES = [
  'url',
  'home',
  'search',
  'collections',
  'product',
  'collection',
  'page',
  'blog',
] as const;

/** A navigation menu. `main-menu` and `footer` are created when a store is provisioned. */
export const menus = tenantTable(
  'menus',
  {
    handle: text().notNull(),
    title: text().notNull(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('menus_store_id_handle_key').on(table.storeId, table.handle),
    check('menus_version_check', sql`version >= 1`),
  ],
);

/**
 * An item of a menu: a title and a link, under its parent item or at the top. Items are replaced
 * together with their menu; the domain keeps them at most three levels deep and 200 per menu.
 */
export const menuItems = tenantTable(
  'menu_items',
  {
    menuId: uuid().notNull(),
    parentId: uuid(),
    /** The place among its siblings, from 0. */
    position: integer().notNull(),
    title: text().notNull(),
    linkType: text({ enum: MENU_LINK_TYPES }).notNull(),
    /** The product, collection, page or blog linked to. */
    linkId: uuid(),
    /** The address of a `url` link. */
    url: text(),
  },
  (table) => [
    foreignKey({
      name: 'menu_items_menu_fk',
      columns: [table.storeId, table.menuId],
      foreignColumns: [menus.storeId, menus.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'menu_items_parent_fk',
      columns: [table.storeId, table.parentId],
      foreignColumns: [table.storeId, table.id],
    }).onDelete('cascade'),
    // A menu's items, read together in their order.
    index('menu_items_store_id_menu_id_position_idx').on(
      table.storeId,
      table.menuId,
      table.position,
    ),
    // The children of an item, which go with it.
    index('menu_items_store_id_parent_id_idx').on(table.storeId, table.parentId),
    check('menu_items_position_check', sql`position >= 0`),
    check(
      'menu_items_link_type_check',
      sql`link_type in ('url', 'home', 'search', 'collections', 'product', 'collection', 'page', 'blog')`,
    ),
    check(
      'menu_items_link_check',
      sql`case
        when link_type = 'url' then url is not null and link_id is null
        when link_type in ('home', 'search', 'collections') then url is null and link_id is null
        else link_id is not null and url is null
      end`,
    ),
  ],
);

export const POLICY_TYPES = ['refund', 'privacy', 'terms', 'shipping'] as const;

/** A policy the merchant has saved; without text, it is not shown. */
export const policies = tenantTable(
  'policies',
  {
    type: text({ enum: POLICY_TYPES }).notNull(),
    /** Sanitized when written (security §6.1). */
    bodyHtml: text().notNull(),
    /** From 2: a policy nobody has saved is read as an empty one at version 1. */
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('policies_store_id_type_key').on(table.storeId, table.type),
    check('policies_type_check', sql`type in ('refund', 'privacy', 'terms', 'shipping')`),
    check('policies_version_check', sql`version >= 2`),
  ],
);
