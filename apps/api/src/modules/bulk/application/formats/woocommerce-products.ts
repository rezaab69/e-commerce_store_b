// WooCommerce's product export (DAT-001; P6-WP10): a row per product and one per variation, which
// names its parent by SKU or `id:<number>` and may stand anywhere in the file. The file is therefore
// read twice: first the variations are gathered by their parent, then each product is put together
// at its own row. What a shopper read under "Additional information" (attributes that are no choice,
// and the measures) becomes a list at the end of the description; categories become tags, and the
// first one the product type. The file does not say what a product's address was: it is taken to be
// what WordPress makes of the name.
import type { ImportColumn, ImportField } from '@sb/contracts';
import { handleFromTitle, handleWithNumber } from '@sb/core';

import type { CsvRow } from '../../domain/csv.ts';
import {
  fileColumn,
  type ForeignProduct,
  type ForeignProductOptions,
  type ForeignProducts,
  ImageList,
  type OwnCells,
  ownColumns,
  ownRow,
  refused,
} from './foreign-products.ts';
import { type ForeignAttribute, type ForeignIssue, ForeignTable } from './foreign-table.ts';
import {
  commaList,
  decimalText,
  escapeHtml,
  GRAMS,
  gramsText,
  paragraphs,
  plainName,
  quantityOf,
  unique,
} from '../../domain/foreign-values.ts';
import type { ProductColumn } from '../../domain/product-csv.ts';

const HANDLES = { maxLength: 255, fallback: 'product' };
const OPTIONS_MAX = 3;
/** Variants one product may become when a variation stands for every value of an attribute. */
const VARIANTS_MAX = 2_000;

const WEIGHT_FIELDS = Object.keys(GRAMS) as (keyof typeof GRAMS)[];
const MEASURES = ['length', 'width', 'height'] as const;

const FILLED_BY: Readonly<Partial<Record<ProductColumn, readonly ImportField[]>>> = {
  Handle: [],
  Title: ['title'],
  Description: ['description', 'shortDescription'],
  Status: ['published', 'visibility'],
  Vendor: ['vendor'],
  'Product Type': ['categories'],
  Tags: ['tags', 'categories', 'featured'],
  'SEO Title': ['seoTitle'],
  'SEO Description': ['seoDescription'],
  'Option1 Name': [],
  'Option1 Value': [],
  'Option2 Name': [],
  'Option2 Value': [],
  'Option3 Name': [],
  'Option3 Value': [],
  'Variant SKU': ['sku'],
  'Variant Barcode': ['barcode'],
  'Variant Price': ['price'],
  'Variant Compare At Price': ['salePrice'],
  'Variant Taxable': ['taxStatus'],
  'Variant Requires Shipping': [],
  'Variant Weight (g)': WEIGHT_FIELDS,
  'Variant Inventory Tracked': ['inventoryQuantity', 'inStock'],
  'Variant Inventory Policy': ['inventoryPolicy'],
  'Variant Low Stock Threshold': ['lowStockThreshold'],
  'Variant Image': ['imageUrls'],
  'Image URLs': ['imageUrls'],
};

/** WordPress's address for a title: Latin letters without their marks, the others as they are. */
export function wordpressSlug(title: string): string {
  return title
    .normalize('NFD')
    .replaceAll(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replaceAll(/[./\u2013\u2014\u00a0]/gu, '-')
    .replaceAll(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replaceAll(/[\s-]+/gu, '-')
    .replaceAll(/^-|-$/gu, '');
}

/** WordPress writes the line breaks of a text as `\n`, and such letters themselves as `\\n`. */
function textOf(raw: string): string {
  return raw.replaceAll(/(\\{1,2})n/gu, (_match, slashes: string) =>
    slashes.length === 1 ? '\n' : '\\n',
  );
}

/** Whether the sale is on: a day alone counts from its start, and to its end. */
function saleOf(starts: string, ends: string, now: Date): 'on' | 'coming' | 'over' {
  const start = Date.parse(starts);
  const end = Date.parse(/^\d{4}-\d{2}-\d{2}$/u.test(ends) ? `${ends}T23:59:59Z` : ends);
  if (!Number.isNaN(start) && start > now.getTime()) return 'coming';
  return !Number.isNaN(end) && end < now.getTime() ? 'over' : 'on';
}

interface Choice {
  readonly row: CsvRow;
  readonly values: readonly string[];
  /** The first variant of its row, which alone gets the row's quantity. */
  readonly isFirst: boolean;
}

class WooProducts {
  readonly #table: ForeignTable;
  readonly #own: readonly ProductColumn[];
  readonly #options: ForeignProductOptions;
  readonly #used = new Map<string, number>();
  readonly #slugs = new Map<string, number>();

  constructor(table: ForeignTable, own: readonly ProductColumn[], options: ForeignProductOptions) {
    this.#table = table;
    this.#own = own;
    this.#options = options;
  }

  typesOf(row: CsvRow): string[] {
    return commaList(this.#table.text(row, 'rowType').toLowerCase());
  }

  /** The product the handle's title names in this file: the second of a name takes a number. */
  #addressOf(title: string): { readonly handle: string; readonly oldPath: string } {
    const numbered = (base: string, seen: Map<string, number>, next: (n: number) => string) => {
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      return count === 1 ? base : next(count);
    };
    const base = handleFromTitle(title, HANDLES);
    const slug = wordpressSlug(title);
    return {
      handle: numbered(base, this.#used, (n) => handleWithNumber(base, n, HANDLES)),
      oldPath: `/product/${numbered(slug, this.#slugs, (n) => `${slug}-${String(n)}`)}`,
    };
  }

  #statusOf(row: CsvRow): string {
    const published = this.#table.text(row, 'published').toLowerCase();
    const isPublic = published === '' || published === '1' || published === 'true';
    return isPublic && this.#table.text(row, 'visibility').toLowerCase() !== 'hidden'
      ? 'active'
      : 'draft';
  }

  #description(row: CsvRow, varied: readonly string[]): string {
    const table = this.#table;
    const [short, long] = [
      paragraphs(textOf(table.text(row, 'shortDescription'))),
      paragraphs(textOf(table.text(row, 'description'))),
    ];
    const facts: Pick<ForeignAttribute, 'name' | 'values'>[] = [
      ...table
        .attributes(row)
        .filter(
          ({ name, values, isVisible }) =>
            values !== '' && isVisible && !varied.includes(name.toLowerCase()),
        )
        .map(({ name, values }) => ({ name, values: commaList(values).join(', ') })),
      ...MEASURES.flatMap((field) => {
        const values = table.text(row, field);
        return values === '' || values === '0'
          ? []
          : [{ name: table.columnName(field) ?? '', values }];
      }),
    ];
    const list = facts
      .map(
        ({ name, values }) =>
          `<li><strong>${escapeHtml(plainName(name))}:</strong> ${escapeHtml(plainName(values))}</li>`,
      )
      .join('');
    return `${short === long ? '' : short}${long}${list === '' ? '' : `<ul>${list}</ul>`}`;
  }

  /** An SEO plugin's text, unless it is a pattern the plugin fills in. */
  #seo(row: CsvRow, field: 'seoTitle' | 'seoDescription'): string {
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- linear: a match starts at a percent sign, which the repetition does not take
    const text = this.#table.text(row, field);
    return /%[a-z_]+%/iu.test(text) ? '' : text;
  }

  #grams(row: CsvRow): string {
    for (const field of WEIGHT_FIELDS) {
      const text = this.#table.text(row, field);
      if (text !== '' && text !== '0') return gramsText(text, field);
    }
    return '';
  }

  /** The amounts of a row: while a sale is on its price is the price, and the regular one above it. */
  #prices(row: CsvRow, notices: ForeignIssue[]): { price: string; compareAt: string } {
    const amount = (field: ImportField): string => {
      const text = this.#table.text(row, field);
      return text === '' ? '' : decimalText(text, this.#options.amountsIn);
    };
    const [regular, sale] = [amount('price'), amount('salePrice')];
    if (sale === '' || !(Number(sale) < Number(regular))) return { price: regular, compareAt: '' };
    const ends = this.#table.text(row, 'saleEndsAt');
    const state = saleOf(this.#table.text(row, 'saleStartsAt'), ends, this.#options.now);
    if (state !== 'on') {
      if (state === 'coming') {
        notices.push({
          line: row.line,
          field: 'salePrice',
          message: 'Not carried over: a sale that has not started. Set its price when it does.',
        });
      }
      return { price: regular, compareAt: '' };
    }
    if (ends !== '') {
      notices.push({
        line: row.line,
        field: 'saleEndsAt',
        message:
          'Prices do not change by themselves here: set the regular price when the sale ends.',
      });
    }
    return { price: sale, compareAt: regular };
  }

  /** The variants of a variable product; a variation without a value stands for all of them. */
  #choices(
    parent: CsvRow,
    variations: readonly CsvRow[],
    names: readonly string[],
    notices: ForeignIssue[],
  ): Choice[] | string {
    const table = this.#table;
    const offered = new Map(
      table.attributes(parent).map(({ name, values }) => [name.toLowerCase(), commaList(values)]),
    );
    const isDraft = this.#statusOf(parent) === 'draft';
    const rows = variations.filter((row) => {
      const published = table.text(row, 'published');
      const isHidden = !isDraft && published !== '' && published !== '1';
      if (isHidden) {
        notices.push({
          line: row.line,
          field: 'published',
          message: 'Not carried over: this variation is switched off.',
        });
      } else if (table.text(row, 'price') === '') {
        notices.push({
          line: row.line,
          field: 'price',
          message: 'Not carried over: this variation has no price, so it was not for sale.',
        });
        return false;
      }
      return !isHidden;
    });
    const valuesOf = (row: CsvRow): string[] => {
      const given = new Map(
        table.attributes(row).map(({ name, values }) => [name.toLowerCase(), commaList(values)[0]]),
      );
      return names.map((name) => given.get(name.toLowerCase()) ?? '');
    };
    const found = new Map<string, Choice>();
    const add = (choice: Choice): void => {
      const key = JSON.stringify(choice.values.map((value) => value.toLowerCase()));
      if (!found.has(key)) found.set(key, choice);
    };
    const open: { row: CsvRow; values: string[] }[] = [];
    // A variation that names its values comes before one that stands for the rest.
    for (const row of rows) {
      const values = valuesOf(row);
      if (values.includes('')) open.push({ row, values });
      else add({ row, values, isFirst: true });
    }
    for (const { row, values } of open) {
      let combinations: string[][] = [[]];
      for (const [index, value] of values.entries()) {
        const every =
          value === '' ? (offered.get(names[index]?.toLowerCase() ?? '') ?? []) : [value];
        if (every.length === 0) return `A variation has no value of "${names[index] ?? ''}".`;
        if (combinations.length * every.length > VARIANTS_MAX) {
          return `More than ${String(VARIANTS_MAX)} variants.`;
        }
        combinations = combinations.flatMap((start) => every.map((next) => [...start, next]));
      }
      const before = found.size;
      let isFirst = true;
      for (const combination of combinations) {
        const size = found.size;
        add({ row, values: combination, isFirst });
        if (found.size > size) isFirst = false;
      }
      if (found.size - before > 1) {
        notices.push({
          line: row.line,
          field: null,
          message:
            'This variation stood for several values and became a variant for each' +
            (quantityOf(table.text(row, 'inventoryQuantity')) === null
              ? '.'
              : '; the quantity on hand is on the first of them.'),
        });
      }
    }
    return [...found.values()];
  }

  product(parent: CsvRow, variations: readonly CsvRow[]): ForeignProduct {
    const table = this.#table;
    const text = (row: CsvRow, field: ImportField): string => table.text(row, field);
    const title = plainName(text(parent, 'title'));
    const types = this.typesOf(parent);
    const { handle, oldPath } = this.#addressOf(title);
    const base = { handle, rowCount: 1 + variations.length, firstLine: parent.line };
    const refuse = (field: ImportField | null, message: string): ForeignProduct =>
      refused(base, { line: parent.line, field, message });
    if (title === '') return refuse('title', 'The product needs a name.');
    if (types.includes('grouped')) {
      return refuse('rowType', 'Not carried over: a group of products. The products in it are.');
    }
    if (types.includes('external')) {
      return refuse('rowType', 'Not carried over: a product that is sold on another site.');
    }

    const notices: ForeignIssue[] = [];
    const varied = unique(
      variations.flatMap((row) => table.attributes(row).map(({ name }) => name)),
    );
    const inOrder = table.attributes(parent).map(({ name }) => name.toLowerCase());
    varied.sort((a, b) => inOrder.indexOf(a.toLowerCase()) - inOrder.indexOf(b.toLowerCase()));
    if (varied.length > OPTIONS_MAX) {
      return refuse(
        null,
        `Its variations differ by ${String(varied.length)} attributes; a product has at most ` +
          `${String(OPTIONS_MAX)} options.`,
      );
    }
    const choices = this.#choices(parent, variations, varied, notices);
    if (typeof choices === 'string') return refuse(null, choices);
    const isSimple = choices.length === 0;
    const variants: readonly Choice[] = isSimple
      ? [{ row: parent, values: [], isFirst: true }]
      : choices;

    const images = new ImageList();
    for (const address of commaList(text(parent, 'imageUrls'))) images.add(address);
    if (variations.some((row) => text(row, 'description') !== '')) {
      notices.push({
        line: parent.line,
        field: 'description',
        message: 'Not carried over: the descriptions of single variations.',
      });
    }

    /** A variation's own value, or its product's. */
    const either = (row: CsvRow, field: ImportField): string =>
      text(row, field) || text(parent, field);
    let sharedIsGiven = false;
    const stockOf = ({ row, isFirst }: Choice): number | null => {
      const own = text(row, 'inventoryQuantity');
      if (own.toLowerCase() === 'parent') {
        const shared = quantityOf(text(parent, 'inventoryQuantity')) ?? 0;
        if (sharedIsGiven) return 0;
        sharedIsGiven = true;
        if (variants.length > 1) {
          notices.push({
            line: parent.line,
            field: 'inventoryQuantity',
            message:
              'Its variations shared one quantity: it is on the first variant now. Divide it ' +
              'among them.',
          });
        }
        return shared;
      }
      const quantity = quantityOf(own);
      if (quantity !== null) return isFirst ? quantity : 0;
      // Not counted, but marked as out of stock: counted from now on, with none on hand.
      return table.flag(row, 'inStock') === false ? 0 : null;
    };
    const onHand = variants.map(stockOf);

    const cells = variants.map((choice, index): OwnCells => {
      const { row } = choice;
      const { price, compareAt } = this.#prices(row, notices);
      const kinds = [...types, ...this.typesOf(row)];
      const [picture] = row === parent ? [] : commaList(text(row, 'imageUrls'));
      const backorders = either(row, 'inventoryPolicy').toLowerCase();
      return {
        Handle: handle,
        ...Object.fromEntries(
          varied.flatMap((name, option) => [
            [`Option${String(option + 1)} Name`, isSimple || index > 0 ? '' : plainName(name)],
            [`Option${String(option + 1)} Value`, plainName(choice.values[option] ?? '')],
          ]),
        ),
        'Variant SKU': text(row, 'sku'),
        'Variant Barcode': text(row, 'barcode'),
        'Variant Price': price,
        'Variant Compare At Price': compareAt,
        'Variant Taxable': String(either(row, 'taxStatus').toLowerCase() !== 'none'),
        'Variant Requires Shipping': String(
          !kinds.includes('virtual') && !kinds.includes('downloadable'),
        ),
        'Variant Weight (g)': this.#grams(row) || this.#grams(parent),
        'Variant Inventory Tracked': String(onHand[index] !== null),
        'Variant Inventory Policy': ['1', 'yes', 'notify'].includes(backorders)
          ? 'continue'
          : 'deny',
        'Variant Low Stock Threshold': latinWhole(either(row, 'lowStockThreshold')),
        'Variant Image': picture === undefined ? '' : String(images.add(picture)),
      };
    });

    const hasPrice = variants.some(({ row }) => text(row, 'price') !== '');
    if (!hasPrice) {
      notices.push({
        line: parent.line,
        field: 'price',
        message: 'It has no price, so it was not for sale: imported as a draft.',
      });
    }
    const categories = commaList(text(parent, 'categories')).map((path) =>
      path.split('>').map((name) => plainName(name.trim())),
    );
    const [head = {}] = cells;
    Object.assign(head, {
      Title: title,
      Description: this.#description(
        parent,
        isSimple ? [] : varied.map((name) => name.toLowerCase()),
      ),
      Status: hasPrice ? this.#statusOf(parent) : 'draft',
      Vendor: plainName(commaList(text(parent, 'vendor'))[0] ?? ''),
      'Product Type': categories[0]?.at(-1) ?? '',
      Tags: unique([
        ...commaList(text(parent, 'tags')).map(plainName),
        ...categories.flat(),
        // What a collection of the featured products can be made of.
        ...(table.flag(parent, 'featured') === true ? ['featured'] : []),
      ])
        // A comma parts tags here.
        .map((tag) => tag.replaceAll(',', ' '))
        .join(', '),
      'SEO Title': this.#seo(parent, 'seoTitle'),
      'SEO Description': this.#seo(parent, 'seoDescription'),
      'Image URLs': images.addresses,
    } satisfies OwnCells);
    return {
      ...base,
      rows: variants.map(({ row }, index) => ownRow(this.#own, row.line, cells[index] ?? {})),
      onHand,
      altTexts: images.altTexts,
      notices,
      refusal: null,
      oldPath,
    };
  }

  /** A variation whose product is not in the file. */
  orphan(row: CsvRow): ForeignProduct {
    const parent = this.#table.text(row, 'parent');
    return refused(
      { handle: this.#table.text(row, 'sku') || parent, rowCount: 1, firstLine: row.line },
      {
        line: row.line,
        field: 'parent',
        message:
          parent === ''
            ? 'The variation does not name its product.'
            : `The variation’s product "${parent}" is not in the file.`,
      },
    );
  }
}

function latinWhole(text: string): string {
  const quantity = quantityOf(text);
  return quantity === null ? '' : String(quantity);
}

/** The products of the file in the order of their rows, and the own columns their rows have. */
export function wooCommerceProducts(
  columns: readonly ImportColumn[],
  options: ForeignProductOptions,
): ForeignProducts {
  const table = new ForeignTable(columns);
  const own = ownColumns(table, FILLED_BY);
  return {
    columns: own,
    columnOf: (column) => fileColumn(table, FILLED_BY, column),
    problem: (issue) => table.problem(issue),
    products: async function* (open) {
      const shop = new WooProducts(table, own, options);
      const isVariation = (row: CsvRow): boolean => shop.typesOf(row).includes('variation');
      const waiting = new Map<string, CsvRow[]>();
      for await (const row of open()) {
        if (!isVariation(row)) continue;
        const parent = table.text(row, 'parent').toLowerCase();
        const together = waiting.get(parent);
        if (together === undefined) waiting.set(parent, [row]);
        else together.push(row);
      }
      for await (const row of open()) {
        if (isVariation(row)) continue;
        const names = [table.text(row, 'sku'), `id:${table.text(row, 'rowId')}`]
          .map((name) => name.toLowerCase())
          .filter((name) => name !== '' && name !== 'id:');
        const variations = names.flatMap((name) => waiting.get(name) ?? []);
        for (const name of names) waiting.delete(name);
        yield shop.product(
          row,
          variations.sort((a, b) => a.line - b.line),
        );
      }
      const orphans = [...waiting.values()].flat().sort((a, b) => a.line - b.line);
      for (const row of orphans) yield shop.orphan(row);
    },
  };
}
