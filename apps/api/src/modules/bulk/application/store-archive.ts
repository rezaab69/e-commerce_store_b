// The archive of a whole store (DAT-002; P7.6.2): one ZIP with the CSV files that this platform and
// spreadsheets read, every other record as JSON, and the original files of the media library. It is
// written straight into object storage as it is read, a page at a time, each in a unit of work of
// its own: nothing waits in memory, and no transaction is open while the file is written. What
// changes meanwhile may be in one file and not in another.
import type { Uuid } from '@sb/core';

import { csvRecord } from '../domain/csv.ts';
import {
  auditRows,
  customerRows,
  type ExportPage,
  inventoryRows,
  orderRows,
  productRows,
} from './exports.ts';
import type { ArchivedPage } from './archived-tables.ts';
import { archiveKey } from './files.ts';
import { type BulkMedia, EMPTY_SUMMARY, type RowIssue } from './ports.ts';
import type { JobRunner, RunningJob } from './run.ts';
import { ZipWriter } from './zip.ts';

const ROWS = 500;
const FILES = 100;

/** The number of the archive's layout, for whoever reads it by program. */
const ARCHIVE_VERSION = 1;

const encoder = new TextEncoder();
const BOM = '\uFEFF';

const CSV_FILES = {
  'products.csv': productRows,
  'inventory.csv': inventoryRows,
  'customers.csv': customerRows,
  'orders.csv': orderRows,
  'audit-log.csv': auditRows,
} as const;

/** A name that every system can write, and that stays in its folder. */
export function safeFilename(name: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what must go
  const safe = name.replace(/[\u0000-\u001F\u007F<>:"/\\|?*]/gu, '_').replace(/[. ]+$/u, '');
  return safe === '' ? 'file' : safe;
}

async function* csvBytes(pages: AsyncIterable<ExportPage>): AsyncGenerator<Uint8Array> {
  yield encoder.encode(BOM);
  for await (const { records } of pages) {
    if (records.length > 0) yield encoder.encode(records.map(csvRecord).join(''));
  }
}

/** Counts what was written, which also tells the job that it moves and whether to stop. */
class Progress {
  readonly #running: RunningJob;
  #total = 0;

  constructor(running: RunningJob) {
    this.#running = running;
  }

  get total(): number {
    return this.#total;
  }

  async add(count: number, issues: readonly RowIssue[] = []): Promise<void> {
    if (count === 0 && issues.length === 0) return;
    this.#total += count;
    await this.#running.advance({
      current: this.#total,
      summary: { ...EMPTY_SUMMARY, created: count },
      issues,
    });
  }
}

export class StoreExportRunner implements JobRunner {
  async run(running: RunningJob): Promise<void> {
    const { deps, job, storeId } = running;
    if (job.progressCurrent > 0) {
      await running.update({ progressCurrent: 0, summary: EMPTY_SUMMARY });
    }
    const key = archiveKey(storeId, job.id);
    const file = deps.files.writer(key);
    const zip = new ZipWriter(file);
    const progress = new Progress(running);
    const modifiedAt = deps.clock.now();
    const names: string[] = [];
    const add = async (
      name: string,
      body: AsyncIterable<Uint8Array>,
      compress = true,
    ): Promise<void> => {
      await zip.add({ name, modifiedAt, compress }, body);
      names.push(name);
    };
    try {
      for (const [name, rows] of Object.entries(CSV_FILES)) {
        await add(name, csvBytes(counted(rows(running), progress)));
      }
      for (const name of deps.archive.tables.names) {
        await add(`data/${name}.json`, tableBytes(running, name, progress));
      }
      await this.#media(running, add, progress);
      const manifest = { version: ARCHIVE_VERSION, exportedAt: modifiedAt.toISOString(), names };
      await add('manifest.json', once(encoder.encode(JSON.stringify(manifest, null, 2))));
      await zip.finish();
      await file.finish();
    } catch (error) {
      await file.abort();
      throw error;
    }
    await running.update({ resultKey: key, progressTotal: progress.total });
  }

  /** The originals, named by the identifier their record has in `data/media.json`. */
  async #media(
    running: RunningJob,
    add: (name: string, body: AsyncIterable<Uint8Array>, compress: boolean) => Promise<void>,
    progress: Progress,
  ): Promise<void> {
    const { deps } = running;
    let after: Uuid | null = null;
    do {
      const position: Uuid | null = after;
      const page: Awaited<ReturnType<BulkMedia['filesPage']>> = await running.inStore(() =>
        deps.media.filesPage(position, FILES),
      );
      for (const { filename, id, key } of page.files) {
        const stored = await deps.files.open(key);
        if (stored === null) {
          const message = 'The file is missing in storage.';
          await progress.add(0, [{ line: 0, item: filename, column: null, message }]);
          continue;
        }
        await add(`media/${id}-${safeFilename(filename)}`, stored.body, false);
        await progress.add(1);
      }
      after = page.last;
    } while (after !== null);
  }
}

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield await Promise.resolve(bytes);
}

async function* counted(
  pages: AsyncIterable<ExportPage>,
  progress: Progress,
): AsyncGenerator<ExportPage> {
  for await (const page of pages) {
    yield page;
    await progress.add(page.items);
  }
}

/** A table as an array of JSON, a record on each line. */
async function* tableBytes(
  running: RunningJob,
  name: string,
  progress: Progress,
): AsyncGenerator<Uint8Array> {
  const { archive } = running.deps;
  let after: Uuid | null = null;
  let separator = '[\n';
  do {
    const position: Uuid | null = after;
    const page: ArchivedPage = await running.inStore(() =>
      archive.tables.page(name, position, ROWS),
    );
    if (page.rows.length > 0) {
      yield encoder.encode(separator + page.rows.join(',\n'));
      separator = ',\n';
      await progress.add(page.rows.length);
    }
    after = page.last;
  } while (after !== null);
  yield encoder.encode(separator === ',\n' ? '\n]\n' : '[]\n');
}
