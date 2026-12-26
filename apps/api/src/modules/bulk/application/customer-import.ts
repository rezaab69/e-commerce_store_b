// A customer import (CUS-005; P6.1.3): each row creates the customer of an email or changes the one
// the store has, through the customers module, which decides about consent.
import { importColumns, type ImportSource } from '@sb/contracts';

import type { CsvRow } from '../domain/csv.ts';
import {
  type CustomerHeader,
  customerHeader,
  type CustomerRow,
  readCustomerRow,
} from './formats/customer-csv.ts';
import { ForeignCustomers } from './formats/foreign-customers.ts';
import { columnsProblem, UnreadColumns } from './formats/foreign-table.ts';
import { mappedHeader } from './formats/own-columns.ts';
import { type BulkParams, type BulkSummary, EMPTY_SUMMARY, type RowIssue } from './ports.ts';
import { type HeaderResult, type ReadRow, RowImportRunner } from './row-import.ts';
import type { RunningJob } from './run.ts';

/** The column a problem of the customers module is about. */
const COLUMNS: Readonly<Record<string, string | undefined>> = Object.freeze({
  address1: 'Address 1',
  city: 'City',
  regionCode: 'Region Code',
  postalCode: 'Postal Code',
  countryCode: 'Country Code',
});

interface Header {
  readonly own: CustomerHeader | null;
  readonly foreign: { readonly customers: ForeignCustomers; readonly unread: UnreadColumns } | null;
  /** The file's name for a column of the platform's own format. */
  readonly columnOf: (column: string | null) => string | null;
}

export interface ReadCustomer extends CustomerRow {
  readonly columnOf: Header['columnOf'];
}

export class CustomerImportRunner extends RowImportRunner<Header, ReadCustomer> {
  protected header(fields: readonly string[], params: BulkParams): HeaderResult<Header> {
    const source: ImportSource = params.source ?? 'storebuilder';
    const columns = importColumns('customer_import', source, fields, params.columns);
    if (source === 'storebuilder') {
      const { names, columnOf } = mappedHeader('customer_import', columns);
      const own = customerHeader(names);
      return own.ok ? { ok: true, value: { own: own.value, foreign: null, columnOf } } : own;
    }
    const problem = columnsProblem('customer_import', source, columns);
    if (problem !== null) return { ok: false, error: problem };
    const customers = new ForeignCustomers(columns, source);
    return {
      ok: true,
      value: {
        own: null,
        foreign: { customers, unread: new UnreadColumns(columns) },
        columnOf: (column) => customers.columnOf(column),
      },
    };
  }

  protected override unread({ foreign }: Header): UnreadColumns | null {
    return foreign?.unread ?? null;
  }

  protected read(header: Header, row: CsvRow, now: Date): ReadRow<ReadCustomer> {
    const { own, foreign, columnOf } = header;
    let [format, cells, notices]: [CustomerHeader | null, CsvRow, readonly RowIssue[]] = [
      own,
      row,
      [],
    ];
    if (foreign !== null) {
      const customer = foreign.customers.read(row);
      const itsHeader = customerHeader(customer.header);
      if (!itsHeader.ok) throw new Error(itsHeader.error);
      const item = foreign.customers.table.text(row, 'email');
      [format, cells] = [itsHeader.value, customer.row];
      notices = customer.notices.map((notice) => ({
        ...foreign.customers.table.problem(notice),
        item,
      }));
    }
    if (format === null) throw new Error('The file has a header');
    const read = readCustomerRow(format, cells, now);
    if (read.ok) return { row: { ...read.value, columnOf }, notices };
    const item = cells.fields[format.index.get('Email') ?? -1] ?? '';
    return {
      issues: read.error.map(({ line, column, message }) => ({
        line,
        item,
        column: columnOf(column),
        message,
      })),
    };
  }

  protected async apply(
    { deps }: RunningJob,
    batch: readonly ReadRow<ReadCustomer>[],
  ): Promise<{ summary: BulkSummary; issues: RowIssue[] }> {
    const summary = { ...EMPTY_SUMMARY };
    const issues: RowIssue[] = [];
    for (const read of batch) {
      if ('issues' in read) {
        issues.push(...read.issues);
        summary.failed += 1;
        continue;
      }
      const { line, customer, columnOf } = read.row;
      const outcome = await deps.customers.importCustomer(customer);
      if (outcome.ok) {
        summary[outcome.value] += 1;
        issues.push(...(read.notices ?? []));
        continue;
      }
      summary.failed += 1;
      const found = outcome.error.issues;
      for (const { path, message } of found.length > 0
        ? found
        : [{ path: '', message: outcome.error.message }]) {
        issues.push({
          line,
          item: customer.email,
          column: columnOf(COLUMNS[path] ?? null),
          message,
        });
      }
    }
    return { summary, issues };
  }
}
