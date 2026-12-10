import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  INVENTORY_COLUMNS,
  inventoryHeader,
  inventoryRecord,
  readInventoryRow,
} from './inventory-csv.ts';

const VARIANT = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e02' as Uuid;
const VARIANT_ID = encodeTypeId(ID_PREFIXES.variant, VARIANT);

function headerOf(fields: string[]) {
  const header = inventoryHeader(fields);
  if (!header.ok) throw new Error(header.error);
  return header.value;
}

describe('the inventory CSV', () => {
  it('needs On Hand and a way to name the variant; takes an export’s columns', () => {
    expect(inventoryHeader([...INVENTORY_COLUMNS]).ok).toBe(true);
    expect(inventoryHeader(['sku', 'on hand']).ok).toBe(true);
    expect(inventoryHeader(['SKU'])).toMatchObject({ ok: false });
    expect(inventoryHeader(['Location', 'On Hand'])).toMatchObject({ ok: false });
    expect(inventoryHeader(['SKU', 'On Hand', 'Bin'])).toMatchObject({ ok: false });
  });

  it('reads a row by variant identifier or SKU, at a location or the default one', () => {
    const header = headerOf(['Location', 'SKU', 'Variant ID', 'On Hand']);
    expect(readInventoryRow(header, { line: 2, fields: ['Shop', '', VARIANT_ID, '12'] })).toEqual({
      ok: true,
      value: { line: 2, variantId: VARIANT, sku: null, location: 'Shop', onHand: 12 },
    });
    expect(readInventoryRow(header, { line: 3, fields: ['', 'MUG', '', "'-3"] })).toEqual({
      ok: true,
      value: { line: 3, variantId: null, sku: 'MUG', location: null, onHand: -3 },
    });
  });

  it('reports what it cannot read', () => {
    const header = headerOf(['SKU', 'Variant ID', 'On Hand']);
    const issues = (fields: string[]) => {
      const row = readInventoryRow(header, { line: 4, fields });
      return row.ok ? [] : row.error.map(({ column, code }) => [column, code]);
    };
    expect(issues(['', '', '1'])).toEqual([['SKU', 'required']]);
    expect(issues(['A', 'var_nope', '1'])).toEqual([['Variant ID', 'invalid']]);
    expect(issues(['A', '', ''])).toEqual([['On Hand', 'required']]);
    expect(issues(['A', '', '1.5'])).toEqual([['On Hand', 'invalid']]);
    expect(issues(['A', '', '1000000001'])).toEqual([['On Hand', 'invalid']]);
  });

  it('writes a level as a row that reads back', () => {
    const record = inventoryRecord({
      location: 'Shop',
      productTitle: '=Mug',
      variantTitle: 'Default',
      sku: 'MUG',
      variantId: VARIANT,
      onHand: -2,
      committed: 1,
      available: -3,
    });
    expect(record).toEqual(['Shop', "'=Mug", 'Default', 'MUG', VARIANT_ID, "'-2", '1', "'-3"]);
    const read = readInventoryRow(headerOf([...INVENTORY_COLUMNS]), { line: 2, fields: record });
    expect(read).toEqual({
      ok: true,
      value: { line: 2, variantId: VARIANT, sku: 'MUG', location: 'Shop', onHand: -2 },
    });
  });
});
