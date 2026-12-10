// Exports (CAT-008, INV-006; P2.7.4): the products the filters select, or the stock levels of one
// location or all, written as CSV to the job's result file a page at a time, so that no unit of
// work stays open while the file is written. An export that stopped starts again from the
// beginning: its file is written in one piece or not at all.
import { decodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

import type { ExportedProduct, ExportFilters } from '../../catalog/index.ts';
import { INVENTORY_COLUMNS, inventoryRecord } from '../domain/inventory-csv.ts';
import { PRODUCT_COLUMNS, productRecords } from '../domain/product-csv.ts';
import { CsvFileWriter, jobFileKey } from './files.ts';
import { type BulkInventory, EMPTY_SUMMARY } from './ports.ts';
import type { JobRunner, RunningJob } from './run.ts';

const PAGE = 100;

const STATUSES = ['draft', 'active', 'archived'] as const;
const STOCK = ['in_stock', 'out_of_stock'] as const;

type ExportFilterKey = 'q' | 'status' | 'vendor' | 'productType' | 'tag' | 'collectionId' | 'stock';

/** The product list's filters from the job's parameters, as the contract checked them. */
function exportFiltersOf(
  filters: Readonly<Partial<Record<ExportFilterKey, string>>> = {},
): ExportFilters {
  const collection =
    filters.collectionId === undefined
      ? null
      : decodeTypeId(ID_PREFIXES.collection, filters.collectionId);
  const oneOf = <T extends string>(values: readonly T[], value: string | undefined): T | null =>
    values.find((candidate) => candidate === value) ?? null;
  return {
    search: filters.q ?? null,
    status: oneOf(STATUSES, filters.status),
    vendor: filters.vendor ?? null,
    productType: filters.productType ?? null,
    tag: filters.tag ?? null,
    collectionId: collection?.ok === true ? collection.value : null,
    stock: oneOf(STOCK, filters.stock),
  };
}

/** Writes the file, then stores it; a cancelled or failed export stores nothing. */
async function writeExport(
  running: RunningJob,
  write: (file: CsvFileWriter, written: (count: number) => Promise<void>) => Promise<void>,
): Promise<void> {
  if (running.job.progressCurrent > 0) {
    await running.update({ progressCurrent: 0, summary: EMPTY_SUMMARY });
  }
  const key = jobFileKey(running.storeId, running.job.id, 'result');
  const file = new CsvFileWriter(running.deps.files.writer(key));
  let total = 0;
  try {
    await write(file, async (count) => {
      total += count;
      await running.advance({
        current: total,
        summary: { ...EMPTY_SUMMARY, created: count },
        issues: [],
      });
    });
    await file.finish();
  } catch (error) {
    await file.abort();
    throw error;
  }
  await running.update({ resultKey: key, progressTotal: total });
}

export class ProductExportRunner implements JobRunner {
  async run(running: RunningJob): Promise<void> {
    const { deps, storeId } = running;
    const filters = exportFiltersOf(running.job.params.filters);
    const exponent = await deps.currency.exponentOf(storeId);
    await writeExport(running, async (file, written) => {
      await file.write(PRODUCT_COLUMNS);
      let after: { value: Date; id: Uuid } | null = null;
      for (;;) {
        const position: { value: Date; id: Uuid } | null = after;
        const page: readonly ExportedProduct[] = await running.inStore(() =>
          deps.catalog.exportPage(filters, position, PAGE),
        );
        for (const product of page) {
          for (const record of productRecords(product, exponent)) await file.write(record);
        }
        if (page.length > 0) await written(page.length);
        const last: ExportedProduct | undefined = page.at(-1);
        if (last === undefined || page.length < PAGE) return;
        after = { value: last.createdAt, id: last.id };
      }
    });
  }
}

export class InventoryExportRunner implements JobRunner {
  async run(running: RunningJob): Promise<void> {
    const { deps } = running;
    const wanted = running.job.params.locationId ?? null;
    const locations = (await running.inStore(() => deps.inventory.locations())).filter(
      ({ id }) => wanted === null || id === wanted,
    );
    await writeExport(running, async (file, written) => {
      await file.write(INVENTORY_COLUMNS);
      for (const location of locations) {
        let after: Uuid | null = null;
        for (;;) {
          const position: Uuid | null = after;
          const page: Awaited<ReturnType<BulkInventory['levels']>> = await running.inStore(() =>
            deps.inventory.levels(location.id, position, PAGE),
          );
          for (const level of page.levels) {
            await file.write(inventoryRecord({ ...level, location: location.name }));
          }
          if (page.levels.length > 0) await written(page.levels.length);
          if (page.last === null) break;
          after = page.last;
        }
      }
    });
  }
}
