// A size chart as a merchant types it (one row per line, its cells apart by `|`), and which size of it
// fits a shopper. Pure, so that the server draws the chart and the browser reckons with it. Bodies are
// measured here, not money.

/** A measurement as the chart gives it: from one number to another, or one number alone. */
export interface Measure {
  readonly low: number;
  readonly high: number;
}

interface SizeRow {
  readonly size: string;
  /** One for each column but the first; as written where it is no measurement. */
  readonly cells: readonly (Measure | string)[];
}

export interface SizeChart {
  /** The name of the first column, such as "Size". */
  readonly corner: string;
  readonly columns: readonly string[];
  readonly rows: readonly SizeRow[];
}

export type LengthUnit = 'cm' | 'in';

const CENTIMETRES_PER_INCH = 2.54;

/** Persian and Arabic digits, and their decimal mark, as the ones numbers are read with. */
export function westernDigits(text: string): string {
  return text
    .replace(/[\u06F0-\u06F9]/gu, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/gu, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/\u066B/gu, '.');
}

/** `84`, `84.5`, `80-84` or `80–84`, in any of the digits; `null` for anything else. */
function measureOf(cell: string): Measure | null {
  const parts = westernDigits(cell)
    .split(/[-\u2013\u2014]/u)
    .map((part) => part.trim());
  const [low, high = low] = parts.map((part) =>
    /^\d{1,3}(?:[.,]\d{1,2})?$/u.test(part) ? Number(part.replace(',', '.')) : null,
  );
  if (parts.length > 2 || low === undefined || low === null) return null;
  return high === null || high === undefined || high < low ? null : { low, high };
}

/** The chart that `text` writes down; `null` while it has no row under its heading. */
export function parseSizeChart(text: string | null): SizeChart | null {
  const [heading, ...lines] = (text ?? '')
    .split(/\r?\n/u)
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((cells) => cells.some((cell) => cell !== ''));
  if (heading === undefined || lines.length === 0) return null;
  const [corner = '', ...columns] = heading;
  if (columns.length === 0) return null;
  return {
    corner,
    columns,
    rows: lines.map(([size = '', ...cells]) => ({
      size,
      cells: columns.map((_, index) => {
        const cell = cells[index] ?? '';
        return measureOf(cell) ?? cell;
      }),
    })),
  };
}

/** The columns with a measurement in every row, by their index: what a shopper can compare. */
export function measuredColumns({ columns, rows }: SizeChart): number[] {
  return columns.flatMap((_, index) =>
    rows.every(({ cells }) => typeof cells[index] === 'object') ? [index] : [],
  );
}

/** A length in the other unit: whole centimetres, half inches. */
export function converted(length: number, from: LengthUnit, to: LengthUnit): number {
  if (from === to) return length;
  return to === 'cm'
    ? Math.round(length * CENTIMETRES_PER_INCH)
    : Math.round((length / CENTIMETRES_PER_INCH) * 2) / 2;
}

/**
 * The first size, from the top of the chart, with room for every measurement given: `lengths` has one
 * for each column, `null` where the shopper gave none. `null` when none was given, or none has room.
 */
export function sizeFor(chart: SizeChart, lengths: readonly (number | null)[]): string | null {
  if (lengths.every((length) => length === null)) return null;
  const fitting = chart.rows.find(({ cells }) =>
    cells.every((cell, index) => {
      const length = lengths[index] ?? null;
      return length === null || typeof cell !== 'object' || length <= cell.high;
    }),
  );
  return fitting?.size ?? null;
}
