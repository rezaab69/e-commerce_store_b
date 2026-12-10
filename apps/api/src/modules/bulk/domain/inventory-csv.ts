// The inventory CSV (INV-006; P2.7.4), documented in the bulk module's README: one row per level,
// the variant named by its identifier or else its SKU, the location by its name (the default
// location when empty), and the quantity on hand it is to have. An export writes the same
// columns with the names that help a person read it; an import reads them and ignores those it
// does not need.
import { decodeTypeId, encodeTypeId, err, ID_PREFIXES, ok, type Result, type Uuid } from '@sb/core';

import type { CsvRow } from './csv.ts';
import { escapeCell, unescapeCell } from './csv-values.ts';

export const INVENTORY_COLUMNS = [
  'Location',
  'Product',
  'Variant',
  'SKU',
  'Variant ID',
  'On Hand',
  'Committed',
  'Available',
] as const;

type InventoryColumn = (typeof INVENTORY_COLUMNS)[number];

/** On hand stays within one billion either way (INV-001). */
const ON_HAND_LIMIT = 1_000_000_000;

const BY_NAME = new Map<string, InventoryColumn>(
  INVENTORY_COLUMNS.map((column) => [column.toLowerCase(), column]),
);

export interface InventoryHeader {
  readonly index: ReadonlyMap<InventoryColumn, number>;
}

export interface InventoryIssue {
  readonly line: number;
  readonly column: InventoryColumn;
  readonly code: 'required' | 'invalid';
  readonly message: string;
}

export interface InventoryRow {
  readonly line: number;
  readonly variantId: Uuid | null;
  readonly sku: string | null;
  /** A location's name; `null` for the default location. */
  readonly location: string | null;
  readonly onHand: number;
}

export function inventoryHeader(
  fields: readonly string[],
): { ok: true; value: InventoryHeader } | { ok: false; error: string } {
  const index = new Map<InventoryColumn, number>();
  const unknown: string[] = [];
  for (const [position, field] of fields.entries()) {
    const column = BY_NAME.get(field.trim().toLowerCase());
    if (column === undefined) unknown.push(field.trim());
    else if (index.has(column)) {
      return { ok: false, error: `The column "${column}" is there twice.` };
    } else index.set(column, position);
  }
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `Unknown columns: ${unknown.map((name) => `"${name}"`).join(', ')}.`,
    };
  }
  if (!index.has('On Hand')) return { ok: false, error: 'The column "On Hand" is required.' };
  if (!index.has('Variant ID') && !index.has('SKU')) {
    return { ok: false, error: 'The column "Variant ID" or "SKU" is required.' };
  }
  return { ok: true, value: { index } };
}

/** A whole number within one billion either way, signed. */
function onHandOf(text: string): number | null {
  if (!/^-?\d{1,10}$/u.test(text)) return null;
  const value = Number(text);
  return Math.abs(value) <= ON_HAND_LIMIT ? value : null;
}

export function readInventoryRow(
  header: InventoryHeader,
  row: CsvRow,
): Result<InventoryRow, InventoryIssue[]> {
  const text = (column: InventoryColumn): string => {
    const position = header.index.get(column);
    return position === undefined ? '' : unescapeCell(row.fields[position] ?? '').trim();
  };
  const issues: InventoryIssue[] = [];
  const issue = (column: InventoryColumn, code: InventoryIssue['code'], message: string): void => {
    issues.push({ line: row.line, column, code, message });
  };

  const idText = text('Variant ID');
  let variantId: Uuid | null = null;
  if (idText !== '') {
    const decoded = decodeTypeId(ID_PREFIXES.variant, idText);
    if (decoded.ok) variantId = decoded.value;
    else issue('Variant ID', 'invalid', 'A variant identifier (var_…).');
  }
  const sku = text('SKU') === '' ? null : text('SKU');
  if (idText === '' && sku === null) {
    issue(
      header.index.has('SKU') ? 'SKU' : 'Variant ID',
      'required',
      'Name the variant by its identifier or SKU.',
    );
  }
  const onHandText = text('On Hand');
  const onHand = onHandText === '' ? null : onHandOf(onHandText);
  if (onHandText === '') issue('On Hand', 'required', 'The quantity on hand is required.');
  else if (onHand === null) {
    issue('On Hand', 'invalid', 'A whole number within one billion either way.');
  }
  if (issues.length > 0 || onHand === null) return err(issues);
  const location = text('Location');
  return ok({
    line: row.line,
    variantId,
    sku,
    location: location === '' ? null : location,
    onHand,
  });
}

export interface LevelForExport {
  readonly location: string;
  readonly productTitle: string;
  readonly variantTitle: string;
  readonly sku: string | null;
  readonly variantId: Uuid;
  readonly onHand: number;
  readonly committed: number;
  readonly available: number;
}

/** The level's row, in `INVENTORY_COLUMNS` order, each cell escaped. */
export function inventoryRecord(level: LevelForExport): string[] {
  return [
    level.location,
    level.productTitle,
    level.variantTitle,
    level.sku ?? '',
    encodeTypeId(ID_PREFIXES.variant, level.variantId),
    String(level.onHand),
    String(level.committed),
    String(level.available),
  ].map(escapeCell);
}
