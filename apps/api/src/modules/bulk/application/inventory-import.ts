// An inventory import (INV-006; P2.7.4): each row sets a variant's quantity on hand at a location,
// as a correction by the user who started the import, through the inventory module. Rows are
// taken a hundred at a time, each batch in one unit of work with the job's progress; a row with a
// problem is reported and the others go on. A dry run rolls each batch back.
import { BULK_IMPORT_MAX_BYTES, BULK_IMPORT_MAX_ROWS } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

import type { CsvRow } from '../domain/csv.ts';
import {
  type InventoryHeader,
  inventoryHeader,
  type InventoryRow,
  readInventoryRow,
} from '../domain/inventory-csv.ts';
import { csvRows, NotCsv } from './files.ts';
import { type BulkLocation, type BulkSummary, EMPTY_SUMMARY, type RowIssue } from './ports.ts';
import { JobFailed, type JobRunner, rolledBack, type RunningJob } from './run.ts';

const BATCH = 100;

type Parsed = { readonly row: InventoryRow } | { readonly issues: readonly RowIssue[] };

function itemOf(row: Pick<InventoryRow, 'sku' | 'variantId'>): string {
  return (
    row.sku ?? (row.variantId === null ? '' : encodeTypeId(ID_PREFIXES.variant, row.variantId))
  );
}

export class InventoryImportRunner implements JobRunner {
  readonly #maxRows: number;

  constructor(options: { readonly maxRows?: number } = {}) {
    this.#maxRows = options.maxRows ?? BULK_IMPORT_MAX_ROWS;
  }

  async run(running: RunningJob): Promise<void> {
    const { job, deps } = running;
    if (job.inputKey === null) throw new JobFailed('file_missing');
    const total = await this.#count(running, job.inputKey);
    if (job.progressTotal !== total) await running.update({ progressTotal: total });
    const opened = await deps.files.open(job.inputKey);
    if (opened === null) throw new JobFailed('file_missing');

    let header: InventoryHeader | null = null;
    let position = 0;
    let batch: Parsed[] = [];
    try {
      for await (const row of csvRows(opened.body)) {
        if (header === null) {
          header = this.#header(row);
          continue;
        }
        position += 1;
        if (position <= running.job.progressCurrent) continue;
        const read = readInventoryRow(header, row);
        batch.push(
          read.ok
            ? { row: read.value }
            : {
                issues: read.error.map((issue) => ({
                  line: issue.line,
                  item: '',
                  column: issue.column,
                  message: issue.message,
                })),
              },
        );
        if (batch.length === BATCH) {
          await this.#batch(running, batch, position);
          batch = [];
        }
      }
    } catch (error) {
      if (error instanceof NotCsv) {
        throw new JobFailed('not_csv', {
          line: error.line ?? 0,
          item: '',
          column: null,
          message: error.message,
        });
      }
      throw error;
    }
    if (header === null) {
      throw new JobFailed('invalid_header', {
        line: 1,
        item: '',
        column: null,
        message: 'The file is empty: it needs a header row.',
      });
    }
    if (batch.length > 0) await this.#batch(running, batch, position);
  }

  async #count(running: RunningJob, key: string): Promise<number> {
    const opened = await running.deps.files.open(key);
    if (opened === null) throw new JobFailed('file_missing');
    if (opened.byteSize > BULK_IMPORT_MAX_BYTES) throw new JobFailed('file_too_large');
    let records = 0;
    try {
      const rows = csvRows(opened.body)[Symbol.asyncIterator]();
      while (!(await rows.next()).done) {
        records += 1;
        if (records - 1 > this.#maxRows) {
          throw new JobFailed('too_many_rows', {
            line: 0,
            item: '',
            column: null,
            message: `A file has at most ${String(this.#maxRows)} rows besides its header.`,
          });
        }
      }
    } catch (error) {
      if (error instanceof NotCsv) {
        throw new JobFailed('not_csv', {
          line: error.line ?? 0,
          item: '',
          column: null,
          message: error.message,
        });
      }
      throw error;
    }
    return Math.max(records - 1, 0);
  }

  #header(row: CsvRow): InventoryHeader {
    const parsed = inventoryHeader(row.fields);
    if (!parsed.ok) {
      throw new JobFailed('invalid_header', {
        line: row.line,
        item: '',
        column: null,
        message: parsed.error,
      });
    }
    return parsed.value;
  }

  async #batch(running: RunningJob, batch: readonly Parsed[], position: number): Promise<void> {
    const apply = () => this.#apply(running, batch);
    if (running.job.dryRun) {
      const outcome = await rolledBack(running.inStore, apply);
      await running.inStore(() => running.advanceInUnit({ current: position, ...outcome }));
    } else {
      await running.inStore(async () => {
        const outcome = await apply();
        await running.advanceInUnit({ current: position, ...outcome });
      });
    }
    running.stopIfAsked();
  }

  /** In the open unit: sets each row's level. */
  async #apply(
    running: RunningJob,
    batch: readonly Parsed[],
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
