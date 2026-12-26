// An import whose every row stands on its own, such as a stock level or a customer. Rows are taken a
// hundred at a time, each batch in one unit of work with the job's progress; a row with a problem is
// reported and the others go on. A dry run rolls each batch back.
import { BULK_IMPORT_MAX_BYTES, BULK_IMPORT_MAX_ROWS } from '@sb/contracts';

import type { CsvRow } from '../domain/csv.ts';
import type { UnreadColumns } from './formats/foreign-table.ts';
import { csvRows, NotCsv } from './files.ts';
import { type BulkParams, type BulkSummary, EMPTY_SUMMARY, type RowIssue } from './ports.ts';
import { JobFailed, type JobRunner, rolledBack, type RunningJob } from './run.ts';

const BATCH = 100;

/** A row to write, with what of it was not carried over; or why it cannot be read. */
export type ReadRow<R> =
  | { readonly row: R; readonly notices?: readonly RowIssue[] }
  | { readonly issues: readonly RowIssue[] };

/** What the first row says of the columns, or why the file cannot be read. */
export type HeaderResult<H> =
  { readonly ok: true; readonly value: H } | { readonly ok: false; readonly error: string };

export abstract class RowImportRunner<H, R> implements JobRunner {
  readonly #maxRows: number;

  constructor(options: { readonly maxRows?: number } = {}) {
    this.#maxRows = options.maxRows ?? BULK_IMPORT_MAX_ROWS;
  }

  protected abstract header(fields: readonly string[], params: BulkParams): HeaderResult<H>;

  /** The file's columns that are not read and are worth telling about; none unless overridden. */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- for those that override it
  protected unread(_header: H): UnreadColumns | null {
    return null;
  }

  protected abstract read(header: H, row: CsvRow, now: Date): ReadRow<R>;

  /** In the open unit: writes the rows, and says what became of each. */
  protected abstract apply(
    running: RunningJob,
    batch: readonly ReadRow<R>[],
  ): Promise<{ readonly summary: BulkSummary; readonly issues: RowIssue[] }>;

  async run(running: RunningJob): Promise<void> {
    const { job, deps } = running;
    if (job.inputKey === null) throw new JobFailed('file_missing');
    const { total, unread } = await this.#count(running, job.inputKey);
    if (job.progressTotal !== total) await running.update({ progressTotal: total });
    if (unread.length > 0 && job.progressCurrent === 0 && job.issueCount === 0) {
      await running.advance({ current: 0, summary: EMPTY_SUMMARY, issues: unread });
    }
    const opened = await deps.files.open(job.inputKey);
    if (opened === null) throw new JobFailed('file_missing');

    let header: H | null = null;
    let position = 0;
    let batch: ReadRow<R>[] = [];
    try {
      for await (const row of csvRows(opened.body)) {
        if (header === null) {
          header = this.#header(row, job.params);
          continue;
        }
        position += 1;
        if (position <= running.job.progressCurrent) continue;
        batch.push(this.read(header, row, deps.clock.now()));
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

  async #count(
    running: RunningJob,
    key: string,
  ): Promise<{ readonly total: number; readonly unread: readonly RowIssue[] }> {
    const opened = await running.deps.files.open(key);
    if (opened === null) throw new JobFailed('file_missing');
    if (opened.byteSize > BULK_IMPORT_MAX_BYTES) throw new JobFailed('file_too_large');
    let records = 0;
    let unread: UnreadColumns | null = null;
    try {
      for await (const row of csvRows(opened.body)) {
        records += 1;
        if (records === 1) unread = this.unread(this.#header(row, running.job.params));
        else unread?.see(row);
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
    return {
      total: Math.max(records - 1, 0),
      unread: (unread?.problems(1) ?? []).map((problem) => ({ ...problem, item: '' })),
    };
  }

  #header(row: CsvRow, params: BulkParams): H {
    const parsed = this.header(row.fields, params);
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

  async #batch(running: RunningJob, batch: readonly ReadRow<R>[], position: number): Promise<void> {
    const apply = () => this.apply(running, batch);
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
}
