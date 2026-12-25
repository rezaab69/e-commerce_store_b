// Tables of the metafields module (data model §9; CAT-010): the fields a merchant defines for
// products, variants, collections, customers and orders, and their values. An owner is any record of
// one of those kinds, so its identifier has no foreign key; it is the owner's module that says
// whether it exists. Timestamps have no database default: the writer sets them.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';

export const METAFIELD_OWNER_TYPES = [
  'product',
  'variant',
  'collection',
  'customer',
  'order',
] as const;
export const METAFIELD_VALUE_TYPES = [
  'text',
  'multiline_text',
  'rich_text',
  'number',
  'boolean',
  'date',
  'color',
  'url',
  'image',
] as const;

export const metafieldDefinitions = tenantTable(
  'metafield_definitions',
  {
    ownerType: text({ enum: METAFIELD_OWNER_TYPES }).notNull(),
    key: text().notNull(),
    type: text({ enum: METAFIELD_VALUE_TYPES }).notNull(),
    name: text().notNull(),
    description: text().notNull(),
    rules: jsonb().notNull(),
    /** Whether the values are in the Storefront API. */
    isVisible: boolean().notNull(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('metafield_definitions_store_id_owner_type_key_key').on(
      table.storeId,
      table.ownerType,
      table.key,
    ),
    check(
      'metafield_definitions_owner_type_check',
      sql`owner_type in ('product', 'variant', 'collection', 'customer', 'order')`,
    ),
    check(
      'metafield_definitions_type_check',
      sql`type in ('text', 'multiline_text', 'rich_text', 'number', 'boolean', 'date', 'color', 'url', 'image')`,
    ),
    // Customers' and orders' data is never public, whatever wrote the row.
    check(
      'metafield_definitions_is_visible_check',
      sql`not is_visible or owner_type in ('product', 'variant', 'collection')`,
    ),
  ],
);

export const metafieldValues = tenantTable(
  'metafield_values',
  {
    definitionId: uuid().notNull(),
    ownerType: text({ enum: METAFIELD_OWNER_TYPES }).notNull(),
    ownerId: uuid().notNull(),
    /** A string, a number or a boolean, by the definition's type. */
    value: jsonb().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'metafield_values_definition_fk',
      columns: [table.storeId, table.definitionId],
      foreignColumns: [metafieldDefinitions.storeId, metafieldDefinitions.id],
    }).onDelete('cascade'),
    unique('metafield_values_store_id_definition_id_owner_id_key').on(
      table.storeId,
      table.definitionId,
      table.ownerId,
    ),
    index('metafield_values_store_id_owner_id_idx').on(table.storeId, table.ownerId),
    check(
      'metafield_values_value_check',
      sql`jsonb_typeof(value) in ('string', 'number', 'boolean')`,
    ),
  ],
);
