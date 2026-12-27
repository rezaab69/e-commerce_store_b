// How the bulk module reads and writes its CSV files (P2.7.2): read as UTF-8 text in chunks as
// they stream from storage, so a large file never sits in memory whole; written in parts the same
// way. A file whose bytes are not UTF-8, or whose text is not CSV, is not a CSV file. Exports start
// with a byte-order mark, which spreadsheets need to read UTF-8; imports skip it.
import type { Uuid } from '@sb/core';

import { CsvError, CsvReader, type CsvRow, csvRecord } from '../domain/csv.ts';
import { escapeCell } from '../domain/csv-values.ts';
import type { FileWriter, RowIssue } from './ports.ts';

/** The file is not UTF-8 CSV; `line` is where it stopped being so, when known. */
export class NotCsv extends Error {
  readonly line: number | null;

  constructor(message: string, line: number | null) {
    super(message);
    this.name = 'NotCsv';
    this.line = line;
  }
}

/** Fields and records past these are not accepted: a hostile file cannot fill memory. */
// Other platforms write a column for each attribute and piece of metadata: hundreds of them.
const LIMITS = { maxFieldLength: 65_536, maxFields: 1_024 };

/** The records of the bytes, as they arrive. */
export async function* csvRows(body: AsyncIterable<Uint8Array>): AsyncGenerator<CsvRow> {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const reader = new CsvReader(LIMITS);
  try {
    for await (const chunk of body) {
      let text: string;
      try {
        text = decoder.decode(chunk, { stream: true });
      } catch {
        throw new NotCsv('The file is not UTF-8 text.', null);
      }
      yield* reader.push(text);
    }
    let rest: string;
    try {
      rest = decoder.decode();
    } catch {
      throw new NotCsv('The file is not UTF-8 text.', null);
    }
    yield* reader.push(rest);
    yield* reader.end();
  } catch (error) {
    if (error instanceof CsvError) throw new NotCsv(error.message, error.line);
    throw error;
  }
}

const encoder = new TextEncoder();
const BOM = '﻿';

/** Writes records to a file, a part at a time. */
export class CsvFileWriter {
  readonly #writer: FileWriter;
  #pending: string[] = [];
  #pendingLength = 0;

  constructor(writer: FileWriter) {
    this.#writer = writer;
    this.#pending.push(BOM);
  }

  async write(record: readonly string[]): Promise<void> {
    const text = csvRecord(record);
    this.#pending.push(text);
    this.#pendingLength += text.length;
    if (this.#pendingLength >= 256 * 1024) await this.#flush();
  }

  async #flush(): Promise<void> {
    if (this.#pending.length === 0) return;
    const text = this.#pending.join('');
    this.#pending = [];
    this.#pendingLength = 0;
    await this.#writer.write(encoder.encode(text));
  }

  async finish(): Promise<void> {
    await this.#flush();
    await this.#writer.finish();
  }

  abort(): Promise<void> {
    this.#pending = [];
    return this.#writer.abort();
  }
}

const ERROR_REPORT_COLUMNS = ['Line', 'Item', 'Column', 'Problem'] as const;

/** Where a job's files are kept. */
export function jobFileKey(
  storeId: Uuid,
  jobId: Uuid,
  file: 'input' | 'result' | 'errors',
): string {
  return `stores/${storeId}/bulk/${jobId}/${file}.csv`;
}

/** Where the archive of a whole store is kept (P7.6.2). */
export function archiveKey(storeId: Uuid, jobId: Uuid): string {
  return `stores/${storeId}/bulk/${jobId}/result.zip`;
}

/** The redirects from the old addresses of products, as the redirects' import takes them. */
export async function writeRedirects(
  writer: FileWriter,
  redirects: readonly (readonly [from: string, to: string])[],
): Promise<void> {
  const file = new CsvFileWriter(writer);
  await file.write(['from', 'to']);
  for (const redirect of redirects) await file.write(redirect);
  await file.finish();
}

/** The error report: one row per issue, in the order they were found. */
export async function writeErrorReport(
  writer: FileWriter,
  issues: readonly RowIssue[],
): Promise<void> {
  const file = new CsvFileWriter(writer);
  await file.write(ERROR_REPORT_COLUMNS);
  for (const issue of issues) {
    await file.write(
      [
        issue.line === 0 ? '' : String(issue.line),
        issue.item,
        issue.column ?? '',
        issue.message,
      ].map(escapeCell),
    );
  }
  await file.finish();
}
