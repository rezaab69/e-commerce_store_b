// What a product of another platform's export becomes (DAT-001; P6-WP10): rows of this platform's
// own CSV, which are read and checked as any import's, and beside them what that format has no
// column for: the quantities on hand, the images' alternative texts, the old address, and remarks
// about what could not be carried over exactly.
import type { ImportField } from '@sb/contracts';

import type { CsvRow } from '../../domain/csv.ts';
import type { ForeignIssue, ForeignTable } from './foreign-table.ts';
import { imageAddress, ownCell } from '../../domain/foreign-values.ts';
import { PRODUCT_COLUMNS, type ProductColumn, type RowProblem } from '../../domain/product-csv.ts';

export interface ForeignProduct {
  readonly handle: string;
  /** Rows of the platform's own format; none when the product is refused. */
  readonly rows: readonly CsvRow[];
  /** Rows of the file it was read from. */
  readonly rowCount: number;
  readonly firstLine: number;
  /** By row of `rows`: the quantity on hand, or `null` when the file does not say. */
  readonly onHand: readonly (number | null)[];
  /** By image, in the order of `Image URLs`. */
  readonly altTexts: readonly (string | null)[];
  readonly notices: readonly ForeignIssue[];
  /** Why the product cannot be imported. */
  readonly refusal: ForeignIssue | null;
  /** Its address in the old shop, when that differs from the new one. */
  readonly oldPath: string | null;
}

export interface ForeignProductOptions {
  /** What the file's prices are in. */
  readonly amountsIn: 'currency' | 'toman';
  readonly now: Date;
}

/** A platform's products as a file of theirs has them. */
export interface ForeignProducts {
  /** The columns of the own format that the products' rows have. */
  readonly columns: readonly ProductColumn[];
  /** The products in an order that is the same each time; `rows` opens the file from its start. */
  readonly products: (rows: () => AsyncIterable<CsvRow>) => AsyncGenerator<ForeignProduct>;
  /** The file's column that a column of the own format was filled from. */
  readonly columnOf: (column: string) => string | null;
  readonly problem: (issue: ForeignIssue) => RowProblem;
}

type FilledBy = Readonly<Partial<Record<ProductColumn, readonly ImportField[]>>>;

/** The images of a product: each address once, in order, with its text. */
export class ImageList {
  readonly #texts = new Map<string, string | null>();

  /** The image's position, from 1. */
  add(address: string, altText: string | null = null): number {
    const url = imageAddress(address);
    if (!this.#texts.has(url)) this.#texts.set(url, altText);
    return [...this.#texts.keys()].indexOf(url) + 1;
  }

  get addresses(): string {
    return [...this.#texts.keys()].join(' ');
  }

  get altTexts(): (string | null)[] {
    return [...this.#texts.values()];
  }
}

export type OwnCells = Partial<Record<ProductColumn, string>>;

/** The columns of the own format that a file with these fields can fill; the rest stay as they are. */
export function ownColumns(table: ForeignTable, filledBy: FilledBy): readonly ProductColumn[] {
  return PRODUCT_COLUMNS.filter((column) => {
    const fields = filledBy[column];
    return fields !== undefined && (fields.length === 0 || table.has(...fields));
  });
}

export function fileColumn(table: ForeignTable, filledBy: FilledBy, column: string): string | null {
  // Verified boundary: any other text is no key of `filledBy`.
  const field = filledBy[column as ProductColumn]?.find((candidate) => table.has(candidate));
  return field === undefined ? null : table.columnName(field);
}

export function ownRow(columns: readonly ProductColumn[], line: number, cells: OwnCells): CsvRow {
  return { line, fields: columns.map((column) => ownCell(cells[column] ?? '')) };
}

export function refused(
  product: Pick<ForeignProduct, 'handle' | 'rowCount' | 'firstLine'>,
  refusal: ForeignIssue,
): ForeignProduct {
  return { ...product, rows: [], onHand: [], altTexts: [], notices: [], refusal, oldPath: null };
}
