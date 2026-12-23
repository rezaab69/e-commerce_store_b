// The menu and policy tables' rules (data model §8): every index of a store's tables starts with `store_id`,
// every reference between them is composite with it, a handle is unique per store, and an item's
// link has exactly the column its type needs. The migration lint and the integration tests prove
// the SQL; this proves the schema the queries are built from.
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { MENU_LINK_TYPES, menuItems, menus, policies } from './index.ts';

const TENANT_TABLES: readonly PgTable[] = [menus, menuItems, policies];

describe('the policies', () => {
  it('are one of each type per store, of the declared types', () => {
    const { uniqueConstraints, checks } = getTableConfig(policies);
    expect(uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name))).toContainEqual([
      'storeId',
      'type',
    ]);
    expect(checks.map(({ name }) => name).sort()).toEqual([
      'policies_type_check',
      'policies_version_check',
    ]);
  });
});

describe('the menu tables', () => {
  it.each(TENANT_TABLES.map((table) => [getTableConfig(table).name, table] as const))(
    '%s indexes and references a store’s rows by store first',
    (_, table) => {
      const config = getTableConfig(table);

      expect(config.schema).toBe('tenant');
      for (const { config: index } of config.indexes) {
        const [first] = index.columns;
        expect(first && 'name' in first ? first.name : null, index.name).toBe('storeId');
      }
      for (const foreignKey of config.foreignKeys) {
        const { columns, foreignColumns } = foreignKey.reference();
        expect(columns[0]?.name).toBe('storeId');
        expect(foreignColumns[0]?.name).toBe('storeId');
      }
    },
  );

  it('keep one handle per store, and links of the declared types', () => {
    expect(
      getTableConfig(menus).uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name)),
    ).toContainEqual(['storeId', 'handle']);
    expect(
      getTableConfig(menuItems)
        .checks.map(({ name }) => name)
        .sort(),
    ).toEqual(['menu_items_link_check', 'menu_items_link_type_check', 'menu_items_position_check']);
    expect(MENU_LINK_TYPES).toEqual([
      'url',
      'home',
      'search',
      'collections',
      'product',
      'collection',
      'page',
      'blog',
    ]);
  });

  it('delete an item’s children and a menu’s items with them', () => {
    const actions = getTableConfig(menuItems).foreignKeys.map((key) => [
      key.getName(),
      key.onDelete,
    ]);

    expect(actions.sort()).toEqual([
      ['menu_items_menu_fk', 'cascade'],
      ['menu_items_parent_fk', 'cascade'],
    ]);
  });
});
