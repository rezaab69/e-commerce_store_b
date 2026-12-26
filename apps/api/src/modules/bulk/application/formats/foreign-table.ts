// A file of another platform as a table of fields (DAT-001; P6-WP10): the columns are read as the
// mapping of `@sb/contracts` says, and what a row says is asked for by field. The rows are then
// written as rows of this platform's own CSV and read as any import's, so that both go through the
// same checks; problems are told by the column of the merchant's file.
import {
  type AttributePart,
  type ImportColumn,
  type ImportField,
  importFields,
  type ImportSource,
  type MappedImportKind,
  requiredImportFields,
} from '@sb/contracts';

import type { CsvRow } from '../../domain/csv.ts';
import { booleanOf } from '../../domain/csv-values.ts';
import { foreignCell } from '../../domain/foreign-values.ts';
import type { RowProblem } from '../../domain/product-csv.ts';

/** Why the file cannot be read with its columns as they are mapped; `null` when it can. */
export function columnsProblem(
  kind: MappedImportKind,
  source: ImportSource,
  columns: readonly ImportColumn[],
): string | null {
  const seen = new Map<ImportField, string>();
  for (const { name, field } of columns) {
    if (field === null) continue;
    if (!importFields(kind, source).includes(field)) return `"${name}" cannot be read as ${field}.`;
    const other = seen.get(field);
    if (other !== undefined) return `The columns "${other}" and "${name}" are read as the same.`;
    seen.set(field, name);
  }
  const missing = requiredImportFields(kind, source).find((field) => !seen.has(field));
  return missing === undefined ? null : `No column of the file is read as ${missing}.`;
}

export interface ForeignAttribute {
  readonly name: string;
  readonly values: string;
  /** Whether shoppers saw it. */
  readonly isVisible: boolean;
}

/** A problem or a remark about a row, by the field it is about. */
export interface ForeignIssue {
  readonly line: number;
  readonly field: ImportField | null;
  readonly message: string;
}

export class ForeignTable {
  readonly #columns: readonly ImportColumn[];
  readonly #at = new Map<ImportField, number>();
  readonly #attributes = new Map<number, Partial<Record<AttributePart, number>>>();

  constructor(columns: readonly ImportColumn[]) {
    this.#columns = columns;
    for (const [index, { field, attribute }] of columns.entries()) {
      if (field !== null) this.#at.set(field, index);
      if (attribute !== null) {
        const numbered = this.#attributes.get(attribute.number) ?? {};
        numbered[attribute.part] = index;
        this.#attributes.set(attribute.number, numbered);
      }
    }
  }

  has(...fields: readonly ImportField[]): boolean {
    return fields.some((field) => this.#at.has(field));
  }

  /** The cell's text; empty when the file has no such column. */
  text(row: CsvRow, field: ImportField): string {
    const at = this.#at.get(field);
    return at === undefined ? '' : foreignCell(row.fields[at] ?? '');
  }

  flag(row: CsvRow, field: ImportField): boolean | null {
    return booleanOf(this.text(row, field));
  }

  /** The row's attributes that have a name, by their number. */
  attributes(row: CsvRow): ForeignAttribute[] {
    const cell = (at: number | undefined): string =>
      at === undefined ? '' : foreignCell(row.fields[at] ?? '');
    return [...this.#attributes.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, { name, values, visible }]) => ({
        name: cell(name),
        values: cell(values),
        isVisible: cell(visible) !== '0',
      }))
      .filter(({ name }) => name !== '');
  }

  /** The name the file gives the field's column. */
  columnName(field: ImportField): string | null {
    const at = this.#at.get(field);
    return at === undefined ? null : (this.#columns[at]?.name ?? null);
  }

  problem({ line, field, message }: ForeignIssue): RowProblem {
    return { line, column: field === null ? null : this.columnName(field), message };
  }
}

/** Values that say nothing: what a platform writes for a setting left as it was. */
const SAYS_NOTHING = new Set(['', '0', 'false', 'no', 'n/a']);

/**
 * Columns that say how the old shop worked rather than what it sold: who packed a parcel, whether
 * reviews were open, WordPress's own metadata, whose names start with an underscore, and the sums
 * of a customer's orders, which stay with the orders.
 */
const BOOKKEEPING =
  /^(?:meta: _.*|allow customer reviews\?|آیا به مشتری اجازه نوشتن نقد داده شود؟|(?:variant )?fulfillment service|variant weight unit|weight unit for display|customer id|username|نام کاربری|role|نقش|last active|آخرین فعالیت|total spen[td]|total orders|orders|سفارش‌ها|مجموع هزینه ها|aov)$/iu;

/** The columns that are not read and say something in the rows seen, for the report. */
export class UnreadColumns {
  readonly #unread: readonly { readonly index: number; readonly name: string }[];
  readonly #found = new Set<string>();

  constructor(columns: readonly ImportColumn[]) {
    this.#unread = columns.flatMap(({ name, field, attribute }, index) =>
      field === null && attribute === null && name !== '' && !BOOKKEEPING.test(name)
        ? [{ index, name }]
        : [],
    );
  }

  see(row: CsvRow): void {
    for (const { index, name } of this.#unread) {
      if (this.#found.has(name)) continue;
      if (!SAYS_NOTHING.has(foreignCell(row.fields[index] ?? '').toLowerCase())) {
        this.#found.add(name);
      }
    }
  }

  problems(line: number): RowProblem[] {
    return this.#unread
      .filter(({ name }) => this.#found.has(name))
      .map(({ name }) => ({
        line,
        column: name,
        message: 'Not carried over: this column is not read.',
      }));
  }
}
