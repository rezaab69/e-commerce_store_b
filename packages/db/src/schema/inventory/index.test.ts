// The inventory tables' rules (data model §2 and §4): every index starts with `store_id`, every
// reference is composite with it, and the ledger's checks are declared. The migration lint and
// the integration tests prove the SQL; this proves the schema the queries are built from.
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  INVENTORY_ADJUSTMENT_REASONS,
  INVENTORY_MOVEMENT_KINDS,
  inventoryLevels,
  inventoryMovements,
  inventoryReservations,
  locations,
} from './index.ts';

const TABLES: readonly PgTable[] = [
  locations,
  inventoryLevels,
  inventoryMovements,
  inventoryReservations,
];

describe('the inventory tables', () => {
  it.each(TABLES.map((table) => [getTableConfig(table).name, table] as const))(
    '%s indexes and references by store first',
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

  it('keeps one level per variant and location, and one default location per store', () => {
    const levels = getTableConfig(inventoryLevels);
    const places = getTableConfig(locations);

    expect(
      levels.uniqueConstraints.map(({ columns }) => columns.map(({ name }) => name)),
    ).toContainEqual(['storeId', 'variantId', 'locationId']);
    expect(places.indexes.find(({ config }) => config.unique)?.config.where).toBeDefined();
    expect(places.checks.map(({ name }) => name)).toEqual(['locations_default_active_check']);
  });

  it('checks the ledger’s kinds, reasons, actors and deltas', () => {
    const { checks, foreignKeys } = getTableConfig(inventoryMovements);

    expect(checks.map(({ name }) => name).sort()).toEqual(
      [
        'inventory_movements_actor_check',
        'inventory_movements_delta_check',
        'inventory_movements_kind_check',
        'inventory_movements_reason_check',
      ].sort(),
    );
    expect(foreignKeys).toHaveLength(2);
    expect(INVENTORY_MOVEMENT_KINDS).toContain('adjustment');
    expect(INVENTORY_ADJUSTMENT_REASONS).toContain('correction');
  });
});
