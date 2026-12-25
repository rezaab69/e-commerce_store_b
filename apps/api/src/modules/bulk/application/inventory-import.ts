// An inventory import (INV-006; P2.7.4): each row sets a variant's quantity on hand at a location,
// as a correction by the user who started the import, through the inventory module.
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

import type { CsvRow } from '../domain/csv.ts';
import {
  type InventoryHeader,
  inventoryHeader,
  type InventoryRow,
  readInventoryRow,
} from '../domain/inventory-csv.ts';
import { type BulkLocation, type BulkSummary, EMPTY_SUMMARY, type RowIssue } from './ports.ts';
import { type HeaderResult, type ReadRow, RowImportRunner } from './row-import.ts';
import type { RunningJob } from './run.ts';

function itemOf(row: Pick<InventoryRow, 'sku' | 'variantId'>): string {
  return (
    row.sku ?? (row.variantId === null ? '' : encodeTypeId(ID_PREFIXES.variant, row.variantId))
  );
}

export class InventoryImportRunner extends RowImportRunner<InventoryHeader, InventoryRow> {
  protected header(fields: readonly string[]): HeaderResult<InventoryHeader> {
    return inventoryHeader(fields);
  }

  protected read(header: InventoryHeader, row: CsvRow): ReadRow<InventoryRow> {
    const read = readInventoryRow(header, row);
    return read.ok
      ? { row: read.value }
      : {
          issues: read.error.map(({ line, column, message }) => ({
            line,
            item: '',
            column,
            message,
          })),
        };
  }

  /** In the open unit: sets each row's level. */
  protected async apply(
    running: RunningJob,
    batch: readonly ReadRow<InventoryRow>[],
  ): Promise<{ summary: BulkSummary; issues: RowIssue[] }> {
    const { inventory } = running.deps;
    const rows = batch.flatMap((parsed) => ('row' in parsed ? [parsed.row] : []));
    const issues: RowIssue[] = batch.flatMap((parsed) => ('issues' in parsed ? parsed.issues : []));
    let failed = batch.length - rows.length;
    let updated = 0;
    let unchanged = 0;

    const locations = await inventory.locations();
    const skus = [
      ...new Set(
        rows.flatMap(({ sku, variantId }) => (variantId === null && sku !== null ? [sku] : [])),
      ),
    ];
    const bySku =
      skus.length === 0 ? new Map<string, readonly Uuid[]>() : await inventory.variantsBySku(skus);
    const named = [
      ...new Set(rows.flatMap(({ variantId }) => (variantId === null ? [] : [variantId]))),
    ];
    const live = named.length === 0 ? new Set<Uuid>() : await inventory.liveVariants(named);

    for (const row of rows) {
      const issue = (column: string, message: string): void => {
        issues.push({ line: row.line, item: itemOf(row), column, message });
        failed += 1;
      };
      const location = locationOf(locations, row.location);
      if (location === null) {
        issue('Location', 'Not an active location of the store.');
        continue;
      }
      let variantId: Uuid;
      if (row.variantId !== null) {
        if (!live.has(row.variantId)) {
          issue('Variant ID', 'Not a variant of the store.');
          continue;
        }
        variantId = row.variantId;
      } else {
        const found = bySku.get(row.sku ?? '') ?? [];
        const [only] = found;
        if (only === undefined || found.length > 1) {
          issue(
            'SKU',
            found.length === 0
              ? 'No variant of the store has this SKU.'
              : 'Several variants have this SKU: name the variant by its identifier.',
          );
          continue;
        }
        variantId = only;
      }
      const set = await inventory.setOnHand(
        location.id,
        variantId,
        row.onHand,
        running.job.createdBy,
      );
      if (!set.ok) issue('On Hand', set.error);
      else if (set.value === 'changed') updated += 1;
      else unchanged += 1;
    }
    return { summary: { ...EMPTY_SUMMARY, updated, unchanged, failed }, issues };
  }
}

/** The active location with the name, case aside; the default one without a name. */
function locationOf(locations: readonly BulkLocation[], name: string | null): BulkLocation | null {
  const found =
    name === null
      ? locations.find(({ isDefault }) => isDefault)
      : locations.find((location) => location.name.toLowerCase() === name.toLowerCase());
  return found?.isActive === true ? found : null;
}
