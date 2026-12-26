// The product CSV (CAT-008; P2.7.2), documented in the bulk module's README. One row per variant;
// the rows of a product follow each other and share its handle, and the product's own fields are
// read from its first row. A column the file does not have leaves its field as it is; an empty
// cell clears a field that may be empty. Values are written the same way in every locale
// (`csv-values.ts`). This file turns rows into product drafts with the problems of their cells,
// and products into rows; whether a draft is a valid product is the catalog's to say.
import { decodeTypeId, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

import type { CsvRow } from './csv.ts';
import {
  amountOf,
  booleanOf,
  decimalOf,
  escapeCell,
  unescapeCell,
  wholeNumberOf,
} from './csv-values.ts';

export const PRODUCT_COLUMNS = [
  'Handle',
  'Title',
  'Description',
  'Status',
  'Vendor',
  'Product Type',
  'Tags',
  'SEO Title',
  'SEO Description',
  'Option1 Name',
  'Option1 Value',
  'Option2 Name',
  'Option2 Value',
  'Option3 Name',
  'Option3 Value',
  'Variant SKU',
  'Variant Barcode',
  'Variant Price',
  'Variant Compare At Price',
  'Variant Cost',
  'Variant Taxable',
  'Variant Requires Shipping',
  'Variant Weight (g)',
  'Variant Inventory Tracked',
  'Variant Inventory Policy',
  'Variant Low Stock Threshold',
  'Variant Image',
  'Image URLs',
  'Image IDs',
] as const;

export type ProductColumn = (typeof PRODUCT_COLUMNS)[number];

const OPTION_COUNT = 3;
const STATUSES = ['draft', 'active', 'archived'] as const;
const POLICIES = ['deny', 'continue'] as const;
/** Whole numbers are read up to this; the contract's limits apply afterwards. */
const WHOLE_MAX = 999_999_999_999;

/** A problem with a row as the error report tells it, by the name of the file's own column. */
export interface RowProblem {
  readonly line: number;
  readonly column: string | null;
  readonly message: string;
}

/** A problem with a row or cell; `column` is `null` for the row as a whole. */
export interface CellIssue {
  readonly line: number;
  readonly column: ProductColumn | null;
  readonly code: 'required' | 'invalid' | 'unexpected' | 'not_together';
  readonly message: string;
}

export interface VariantDraft {
  readonly line: number;
  readonly sku?: string | null;
  readonly barcode?: string | null;
  readonly optionValues?: readonly string[];
  readonly priceAmount?: number;
  readonly compareAtAmount?: number | null;
  readonly costAmount?: number | null;
  readonly taxable?: boolean;
  readonly requiresShipping?: boolean;
  readonly weightGrams?: number | null;
  readonly inventoryTracked?: boolean;
  readonly inventoryPolicy?: (typeof POLICIES)[number];
  readonly lowStockThreshold?: number | null;
  /** The position of the variant's image among the product's, from 1; `null` for none. */
  readonly image?: number | null;
}

/** An image of the product: an image of the store's library, or else one to fetch. */
export interface ImageRef {
  readonly url: string | null;
  readonly id: Uuid | null;
}

export interface ProductDraft {
  /** Lowercased, as the catalog keeps handles; empty for a row without one. */
  readonly handle: string;
  readonly lines: { readonly first: number; readonly last: number };
  /** Data rows the draft was read from. */
  readonly rowCount: number;
  readonly title?: string;
  readonly descriptionHtml?: string;
  readonly status?: (typeof STATUSES)[number];
  readonly vendor?: string | null;
  readonly productType?: string | null;
  readonly tags?: readonly string[];
  readonly seoTitle?: string | null;
  readonly seoDescription?: string | null;
  readonly options?: readonly { readonly name: string; readonly values: readonly string[] }[];
  readonly variants: readonly VariantDraft[];
  readonly images?: readonly ImageRef[];
  readonly issues: readonly CellIssue[];
}

/** Where each column of the file is. */
export interface ProductHeader {
  readonly index: ReadonlyMap<ProductColumn, number>;
}

const BY_NAME = new Map<string, ProductColumn>(
  PRODUCT_COLUMNS.map((column) => [column.toLowerCase(), column]),
);

/** The file's first record as a header; the message says what is wrong with it. */
export function productHeader(
  fields: readonly (string | null)[],
): { ok: true; value: ProductHeader } | { ok: false; error: string } {
  const index = new Map<ProductColumn, number>();
  const unknown: string[] = [];
  for (const [position, field] of fields.entries()) {
    // Left out by the merchant.
    if (field === null) continue;
    const name = field.trim();
    const column = BY_NAME.get(name.toLowerCase());
    if (column === undefined) {
      unknown.push(name);
      continue;
    }
    if (index.has(column)) return { ok: false, error: `The column "${column}" is there twice.` };
    index.set(column, position);
  }
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `Unknown columns: ${unknown.map((name) => `"${name}"`).join(', ')}.`,
    };
  }
  if (!index.has('Handle')) return { ok: false, error: 'The column "Handle" is required.' };
  for (let option = 1; option <= OPTION_COUNT; option += 1) {
    const name = index.has(`Option${String(option)} Name` as ProductColumn);
    const value = index.has(`Option${String(option)} Value` as ProductColumn);
    if (name !== value) {
      return {
        ok: false,
        error: `"Option${String(option)} Name" and "Option${String(option)} Value" go together.`,
      };
    }
  }
  return { ok: true, value: { index } };
}

const optionName = (option: number): ProductColumn =>
  `Option${String(option)} Name` as ProductColumn;
const optionValue = (option: number): ProductColumn =>
  `Option${String(option)} Value` as ProductColumn;

/** Reads the cells of one row, collecting the problems of those it cannot read. */
class RowReader {
  readonly #header: ProductHeader;
  readonly #row: CsvRow;
  readonly issues: CellIssue[];

  constructor(header: ProductHeader, row: CsvRow, issues: CellIssue[]) {
    this.#header = header;
    this.#row = row;
    this.issues = issues;
  }

  has(column: ProductColumn): boolean {
    return this.#header.index.has(column);
  }

  /** The cell's text, trimmed and unescaped; `undefined` without the column. */
  text(column: ProductColumn): string | undefined {
    const position = this.#header.index.get(column);
    if (position === undefined) return undefined;
    return unescapeCell(this.#row.fields[position] ?? '').trim();
  }

  issue(column: ProductColumn | null, code: CellIssue['code'], message: string): void {
    this.issues.push({ line: this.#row.line, column, code, message });
  }

  /** Text that may be empty: `null` when it is. */
  nullable(column: ProductColumn): string | null | undefined {
    const text = this.text(column);
    return text === undefined ? undefined : text === '' ? null : text;
  }

  /** A value parsed from a cell that must not be empty when given; empty is `undefined`. */
  parsed<T>(
    column: ProductColumn,
    parse: (text: string) => T | null,
    message: string,
  ): T | undefined {
    const text = this.text(column);
    if (text === undefined || text === '') return undefined;
    const value = parse(text);
    if (value === null) this.issue(column, 'invalid', message);
    return value ?? undefined;
  }

  /** A value parsed from a cell that may be empty, which is `null`. */
  parsedNullable<T>(
    column: ProductColumn,
    parse: (text: string) => T | null,
    message: string,
  ): T | null | undefined {
    const text = this.text(column);
    if (text === undefined) return undefined;
    if (text === '') return null;
    const value = parse(text);
    if (value === null) this.issue(column, 'invalid', message);
    return value;
  }
}

const oneOf =
  <T extends string>(values: readonly T[]) =>
  (text: string): T | null =>
    values.find((value) => value === text.toLowerCase()) ?? null;

/** `T` with each field that may be `undefined` made optional instead. */
type Defined<T> = {
  [K in keyof T as undefined extends T[K] ? never : K]: T[K];
} & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
};

/** Drops `undefined` fields, so that a draft has only what the file says. */
function defined<T extends object>(value: T): Defined<T> {
  // Verified boundary: the entries kept are exactly the fields that are not `undefined`.
  return Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined),
  ) as Defined<T>;
}

interface Group {
  readonly handle: string;
  readonly rows: CsvRow[];
  readonly apart: boolean;
}

/**
 * Turns data rows into product drafts as they arrive: a product is complete when a row of
 * another handle follows it, or at the end.
 */
export class ProductGrouper {
  readonly #header: ProductHeader;
  readonly #exponent: number;
  readonly #seen = new Set<string>();
  #group: Group | null = null;

  constructor(header: ProductHeader, currencyExponent: number) {
    this.#header = header;
    this.#exponent = currencyExponent;
  }

  #handleOf(row: CsvRow): string {
    const position = this.#header.index.get('Handle') ?? 0;
    return unescapeCell(row.fields[position] ?? '')
      .trim()
      .toLowerCase();
  }

  /** A row already imported before the job resumed: only its handle is remembered. */
  skip(row: CsvRow): void {
    this.#seen.add(this.#handleOf(row));
  }

  push(row: CsvRow): ProductDraft[] {
    const handle = this.#handleOf(row);
    const done: ProductDraft[] = [];
    if (this.#group !== null && (handle === '' || handle !== this.#group.handle)) {
      done.push(this.#draft(this.#group));
      this.#group = null;
    }
    if (handle === '') {
      done.push(this.#draft({ handle, rows: [row], apart: false }));
    } else if (this.#group === null) {
      this.#group = { handle, rows: [row], apart: this.#seen.has(handle) };
      this.#seen.add(handle);
    } else {
      this.#group.rows.push(row);
    }
    return done;
  }

  end(): ProductDraft[] {
    const group = this.#group;
    this.#group = null;
    return group === null ? [] : [this.#draft(group)];
  }

  #draft({ handle, rows, apart }: Group): ProductDraft {
    const issues: CellIssue[] = [];
    const [first] = rows;
    if (first === undefined) throw new Error('A product has rows');
    const lines = { first: first.line, last: rows.at(-1)?.line ?? first.line };
    const base = { handle, lines, rowCount: rows.length };
    const head = new RowReader(this.#header, first, issues);
    if (handle === '') {
      head.issue('Handle', 'required', 'Each row needs the handle of its product.');
      return { ...base, variants: [], issues };
    }
    if (apart) {
      head.issue(
        'Handle',
        'not_together',
        'The rows of this product are not together: rows of another product come between them.',
      );
      return { ...base, variants: [], issues };
    }

    const fields = defined({
      title: head.parsed('Title', (text) => text, ''),
      descriptionHtml: head.text('Description'),
      status: head.parsed('Status', oneOf(STATUSES), 'Status is draft, active or archived.'),
      vendor: head.nullable('Vendor'),
      productType: head.nullable('Product Type'),
      tags: head.has('Tags')
        ? (head.text('Tags') ?? '')
            .split(',')
            .map((tag) => tag.trim())
            .filter((tag) => tag !== '')
        : undefined,
      seoTitle: head.nullable('SEO Title'),
      seoDescription: head.nullable('SEO Description'),
    });
    const images = this.#images(head);
    const options = this.#optionNames(head);
    const variants = rows.map((row) => this.#variant(row, options, images, issues));
    return defined({
      ...base,
      ...fields,
      options:
        options === undefined
          ? undefined
          : options.map((name, index) => ({
              name,
              values: [
                ...new Map(
                  variants.flatMap(({ optionValues }) => {
                    const value = optionValues?.[index];
                    return value === undefined ? [] : [[value.toLowerCase(), value] as const];
                  }),
                ).values(),
              ],
            })),
      variants,
      images,
      issues,
    });
  }

  #images(head: RowReader): ImageRef[] | undefined {
    if (!head.has('Image URLs') && !head.has('Image IDs')) return undefined;
    const split = (text: string | undefined): string[] =>
      (text ?? '').split(/\s+/u).filter((part) => part !== '');
    const urls = split(head.text('Image URLs'));
    const ids = split(head.text('Image IDs')).map((text) => {
      const id = decodeTypeId(ID_PREFIXES.media, text);
      return id.ok ? id.value : null;
    });
    if (ids.includes(null)) {
      head.issue(
        'Image IDs',
        'invalid',
        'Image IDs are media identifiers (med_…), apart by spaces.',
      );
      return [];
    }
    return Array.from({ length: Math.max(urls.length, ids.length) }, (_, index) => ({
      url: urls[index] ?? null,
      id: ids[index] ?? null,
    }));
  }

  /** The names of the product's options, from its first row; `undefined` without the columns. */
  #optionNames(head: RowReader): string[] | undefined {
    if (!head.has(optionName(1))) return undefined;
    const names: string[] = [];
    for (let option = 1; option <= OPTION_COUNT; option += 1) {
      const name = head.text(optionName(option)) ?? '';
      if (name === '') continue;
      if (names.length === option - 1) names.push(name);
      else {
        head.issue(
          optionName(option),
          'unexpected',
          'Options are named in order: 1, then 2, then 3.',
        );
      }
    }
    return names;
  }

  #variant(
    row: CsvRow,
    options: readonly string[] | undefined,
    images: readonly ImageRef[] | undefined,
    issues: CellIssue[],
  ): VariantDraft {
    const cells = new RowReader(this.#header, row, issues);
    let optionValues: string[] | undefined;
    if (options !== undefined) {
      optionValues = [];
      for (let option = 1; option <= OPTION_COUNT; option += 1) {
        const value = cells.text(optionValue(option)) ?? '';
        if (option <= options.length) {
          if (value === '') {
            cells.issue(
              optionValue(option),
              'required',
              `A value of "${options[option - 1] ?? ''}" is required.`,
            );
          } else optionValues.push(value);
        } else if (value !== '') {
          cells.issue(
            optionValue(option),
            'unexpected',
            `The product has no option ${String(option)}: its first row names none.`,
          );
        }
      }
    }
    const amount = (text: string): number | null => amountOf(text, this.#exponent);
    const amountMessage = `An amount such as 12.50, with at most ${String(this.#exponent)} decimals.`;
    const whole = (text: string): number | null => wholeNumberOf(text, WHOLE_MAX);
    const yesNo = 'true or false.';
    const imageCount = images?.length ?? 0;
    return defined({
      line: row.line,
      sku: cells.nullable('Variant SKU'),
      barcode: cells.nullable('Variant Barcode'),
      optionValues,
      priceAmount: cells.parsed('Variant Price', amount, amountMessage),
      compareAtAmount: cells.parsedNullable('Variant Compare At Price', amount, amountMessage),
      costAmount: cells.parsedNullable('Variant Cost', amount, amountMessage),
      taxable: cells.parsed('Variant Taxable', booleanOf, yesNo),
      requiresShipping: cells.parsed('Variant Requires Shipping', booleanOf, yesNo),
      weightGrams: cells.parsedNullable('Variant Weight (g)', whole, 'A whole number of grams.'),
      inventoryTracked: cells.parsed('Variant Inventory Tracked', booleanOf, yesNo),
      inventoryPolicy: cells.parsed(
        'Variant Inventory Policy',
        oneOf(POLICIES),
        'deny or continue.',
      ),
      lowStockThreshold: cells.parsedNullable(
        'Variant Low Stock Threshold',
        whole,
        'A whole number.',
      ),
      image: cells.parsedNullable(
        'Variant Image',
        (text) => {
          const position = wholeNumberOf(text, imageCount);
          return position === null || position < 1 ? null : position;
        },
        'The position of one of the product’s images, from 1.',
      ),
    });
  }
}

/** A product as an export reads it. */
export interface ProductForExport {
  readonly handle: string;
  readonly title: string;
  readonly descriptionHtml: string;
  readonly status: string;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly options: readonly { readonly name: string; readonly values: readonly string[] }[];
  /** In order; an image without a URL is left out. */
  readonly images: readonly { readonly id: Uuid; readonly url: string | null }[];
  readonly variants: readonly {
    readonly optionValues: readonly string[];
    readonly sku: string | null;
    readonly barcode: string | null;
    readonly priceAmount: number;
    readonly compareAtAmount: number | null;
    readonly costAmount: number | null;
    readonly taxable: boolean;
    readonly requiresShipping: boolean;
    readonly weightGrams: number | null;
    readonly inventoryTracked: boolean;
    readonly inventoryPolicy: string;
    readonly lowStockThreshold: number | null;
    readonly mediaId: Uuid | null;
  }[];
}

/** The product's rows, in `PRODUCT_COLUMNS` order, each text cell escaped. */
export function productRecords(product: ProductForExport, currencyExponent: number): string[][] {
  const images = product.images.filter(
    (image): image is { id: Uuid; url: string } => image.url !== null,
  );
  const amount = (value: number | null): string =>
    value === null ? '' : decimalOf(value, currencyExponent);
  const whole = (value: number | null): string => (value === null ? '' : String(value));
  return product.variants.map((variant, index) => {
    const first = index === 0;
    const cells: Record<ProductColumn, string> = {
      Handle: product.handle,
      Title: first ? product.title : '',
      Description: first ? product.descriptionHtml : '',
      Status: first ? product.status : '',
      Vendor: first ? (product.vendor ?? '') : '',
      'Product Type': first ? (product.productType ?? '') : '',
      Tags: first ? product.tags.join(', ') : '',
      'SEO Title': first ? (product.seoTitle ?? '') : '',
      'SEO Description': first ? (product.seoDescription ?? '') : '',
      'Option1 Name': '',
      'Option1 Value': '',
      'Option2 Name': '',
      'Option2 Value': '',
      'Option3 Name': '',
      'Option3 Value': '',
      'Variant SKU': variant.sku ?? '',
      'Variant Barcode': variant.barcode ?? '',
      'Variant Price': amount(variant.priceAmount),
      'Variant Compare At Price': amount(variant.compareAtAmount),
      'Variant Cost': amount(variant.costAmount),
      'Variant Taxable': String(variant.taxable),
      'Variant Requires Shipping': String(variant.requiresShipping),
      'Variant Weight (g)': whole(variant.weightGrams),
      'Variant Inventory Tracked': String(variant.inventoryTracked),
      'Variant Inventory Policy': variant.inventoryPolicy,
      'Variant Low Stock Threshold': whole(variant.lowStockThreshold),
      'Variant Image': (() => {
        const position = images.findIndex(({ id }) => id === variant.mediaId);
        return variant.mediaId === null || position === -1 ? '' : String(position + 1);
      })(),
      'Image URLs': first ? images.map(({ url }) => url).join(' ') : '',
      'Image IDs': first
        ? images.map(({ id }) => encodeTypeId(ID_PREFIXES.media, id)).join(' ')
        : '',
    };
    product.options.forEach((option, optionIndex) => {
      if (first) cells[optionName(optionIndex + 1)] = option.name;
      cells[optionValue(optionIndex + 1)] = variant.optionValues[optionIndex] ?? '';
    });
    return PRODUCT_COLUMNS.map((column) => escapeCell(cells[column]));
  });
}
