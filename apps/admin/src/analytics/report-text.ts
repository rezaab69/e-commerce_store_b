// The cells of a report as they are read and as they are written into a CSV file (P6.4.4). The file is
// the same in every language: days as ISO 8601, amounts as decimals with a point, codes as they are.
import { type CurrencyCode, decimalAmount, isCurrencyCode, money } from '@sb/core';

import type { Answer } from '../api.ts';

export type Report = Answer<'getAnalyticsReport'>;
export type ReportColumn = Report['columns'][number];
export type ReportCell = Report['rows'][number][number];

/** What spreadsheets read as a formula when a cell starts with it (security §6.5). */
const FORMULA_START = /^'*[=+\-@\t\r]/;

function field(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function written({ type }: ReportColumn, cell: ReportCell, currency: CurrencyCode | null): string {
  if (cell === null) return '';
  if (typeof cell === 'number') {
    return type === 'money' && currency !== null
      ? decimalAmount(money(cell, currency))
      : String(cell);
  }
  // Text others chose: a campaign's name comes from an address anyone can write.
  return FORMULA_START.test(cell) ? `'${cell}` : cell;
}

/** The report as a CSV file (RFC 4180), with a mark that tells spreadsheets it is UTF-8. */
export function csvOf(
  { columns, rows, currency }: Report,
  heading: (column: ReportColumn) => string,
): string {
  const known = isCurrencyCode(currency) ? currency : null;
  const lines = [
    columns.map((column) =>
      field(column.type === 'money' ? `${heading(column)} (${currency})` : heading(column)),
    ),
    ...rows.map((row) =>
      columns.map((column, index) => field(written(column, row[index] ?? null, known))),
    ),
  ];
  return `\u{FEFF}${lines.map((line) => `${line.join(',')}\r\n`).join('')}`;
}
