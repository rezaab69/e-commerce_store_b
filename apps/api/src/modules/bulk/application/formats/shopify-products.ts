// Shopify's product export (DAT-001; P6-WP10): one row per variant or image, the rows of a product
// after each other with its handle, the product's own fields on the first. A product without options
// has one called Title with the value Default Title. Its images are a row each, in their order.
import type { ImportColumn, ImportField } from '@sb/contracts';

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
import { type ForeignIssue, ForeignTable } from './foreign-table.ts';
import {
  decimalText,
  gramsText,
  paragraphs,
  quantityOf,
  unique,
} from '../../domain/foreign-values.ts';
import type { ProductColumn } from '../../domain/product-csv.ts';

const OPTIONS = [1, 2, 3] as const;

const FILLED_BY: Readonly<Partial<Record<ProductColumn, readonly ImportField[]>>> = {
  Handle: ['handle'],
  Title: ['title'],
  Description: ['description'],
  Status: ['status', 'published'],
  Vendor: ['vendor'],
  'Product Type': ['productType', 'categories'],
  Tags: ['tags'],
  'SEO Title': ['seoTitle'],
  'SEO Description': ['seoDescription'],
  'Option1 Name': ['option1Name'],
  'Option1 Value': ['option1Name'],
  'Option2 Name': ['option1Name'],
  'Option2 Value': ['option1Name'],
  'Option3 Name': ['option1Name'],
  'Option3 Value': ['option1Name'],
  'Variant SKU': ['sku'],
  'Variant Barcode': ['barcode'],
  'Variant Price': ['price'],
  'Variant Compare At Price': ['compareAtPrice'],
  'Variant Cost': ['cost'],
  'Variant Taxable': ['taxable'],
  'Variant Requires Shipping': ['requiresShipping'],
  'Variant Weight (g)': ['weightGrams'],
  'Variant Inventory Tracked': ['inventoryTracker'],
  'Variant Inventory Policy': ['inventoryPolicy'],
  'Variant Image': ['variantImageUrl'],
  'Image URLs': ['imageUrl', 'variantImageUrl'],
};

/** What only a variant's row has. */
const OF_VARIANT: readonly ImportField[] = ['option1Value', 'sku', 'price', 'inventoryPolicy'];

/** The first of `ean:4006381333931; upc:036000291452`, without the name of its kind. */
function barcodeOf(text: string): string {
  const [first = ''] = text.split(/(?<!\\);/u);
  return first
    .trim()
    .replace(/^[a-z][a-z0-9 _-]*(?<!\\):\s*/iu, '')
    .replaceAll(/\\([\\;:])/gu, '$1');
}

function statusOf(status: string, published: boolean | null): string {
  const named = status.toLowerCase();
  if (named === 'archived') return 'archived';
  // Active, but not in the online shop: here only a draft is not shown.
  return (named === '' || named === 'active') && published !== false ? 'active' : 'draft';
}

function productOf(
  table: ForeignTable,
  columns: readonly ProductColumn[],
  rows: readonly CsvRow[],
  handle: string,
  options: ForeignProductOptions,
): ForeignProduct {
  const [first] = rows;
  if (first === undefined) throw new Error('A product has rows');
  const base = { handle, rowCount: rows.length, firstLine: first.line };
  const head = (field: ImportField): string => table.text(first, field);
  if (table.flag(first, 'giftCard') === true) {
    return refused(base, {
      line: first.line,
      field: 'giftCard',
      message: 'Gift cards are not carried over: this platform does not sell them.',
    });
  }

  const images = new ImageList();
  const placed = rows
    .filter((row) => table.text(row, 'imageUrl') !== '')
    .map((row, index) => ({
      row,
      position: quantityOf(table.text(row, 'imagePosition')) ?? index + 1,
    }))
    .sort((a, b) => a.position - b.position);
  for (const { row } of placed) {
    images.add(table.text(row, 'imageUrl'), table.text(row, 'imageAltText') || null);
  }

  const names = OPTIONS.map((option) => head(`option${option}Name`)).filter((name) => name !== '');
  const isSingle = names.length <= 1 && head('option1Value').toLowerCase() === 'default title';
  const notices: ForeignIssue[] = [];
  const variants = rows.filter(
    (row, index) => index === 0 || OF_VARIANT.some((field) => table.text(row, field) !== ''),
  );
  const cells = variants.map((row, index): OwnCells => {
    const text = (field: ImportField): string => table.text(row, field);
    const amount = (field: ImportField): string =>
      text(field) === '' ? '' : decimalText(text(field), options.amountsIn);
    const [price, compareAt] = [amount('price'), amount('compareAtPrice')];
    const picture = text('variantImageUrl');
    const tracker = text('inventoryTracker');
    if (text('barcode').includes(';')) {
      notices.push({
        line: row.line,
        field: 'barcode',
        message: 'Only the first barcode is carried over: a variant has one.',
      });
    }
    return {
      Handle: handle,
      ...(index > 0
        ? {}
        : {
            Title: head('title'),
            Description: paragraphs(head('description')),
            Status: statusOf(head('status'), table.flag(first, 'published')),
            Vendor: head('vendor'),
            'Product Type': head('productType') || (head('categories').split(' > ').at(-1) ?? ''),
            Tags: unique(
              head('tags')
                .split(',')
                .map((tag) => tag.trim()),
            ).join(', '),
            'SEO Title': head('seoTitle'),
            'SEO Description': head('seoDescription'),
          }),
      ...(isSingle
        ? {}
        : Object.fromEntries(
            OPTIONS.flatMap((option) => [
              [`Option${String(option)} Name`, index > 0 ? '' : head(`option${option}Name`)],
              [`Option${String(option)} Value`, text(`option${option}Value`)],
            ]),
          )),
      'Variant SKU': text('sku'),
      'Variant Barcode': barcodeOf(text('barcode')),
      'Variant Price': price,
      // Shopify keeps one that is no higher than the price, and does not show it.
      'Variant Compare At Price': Number(compareAt) > Number(price) ? compareAt : '',
      'Variant Cost': amount('cost'),
      'Variant Taxable': text('taxable'),
      'Variant Requires Shipping': text('requiresShipping'),
      'Variant Weight (g)': text('weightGrams') && gramsText(text('weightGrams'), 'weightGrams'),
      'Variant Inventory Tracked': String(tracker !== ''),
      'Variant Inventory Policy': text('inventoryPolicy').toLowerCase(),
      'Variant Image': picture === '' ? '' : String(images.add(picture)),
    };
  });
  const [head0 = {}] = cells;
  head0['Image URLs'] = images.addresses;
  return {
    ...base,
    rows: variants.map((row, index) => ownRow(columns, row.line, cells[index] ?? {})),
    onHand: variants.map((row) =>
      table.has('inventoryTracker') && table.text(row, 'inventoryTracker') === ''
        ? null
        : quantityOf(table.text(row, 'inventoryQuantity')),
    ),
    altTexts: images.altTexts,
    notices,
    refusal: null,
    // Shopify's product addresses are the platform's own.
    oldPath: null,
  };
}

/** The products of the file, in its order, and the columns of the own format their rows have. */
export function shopifyProducts(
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
      const seen = new Set<string>();
      let group: CsvRow[] = [];
      let handle = '';
      const done = (): ForeignProduct[] => {
        const [first] = group;
        if (first === undefined) return [];
        const base = { handle, rowCount: group.length, firstLine: first.line };
        const problem = (message: string): ForeignProduct[] => [
          refused(base, { line: first.line, field: 'handle', message }),
        ];
        if (handle === '') return problem('Each row needs the handle of its product.');
        if (seen.has(handle)) {
          return problem(
            'The rows of this product are not together: rows of another product come between them.',
          );
        }
        seen.add(handle);
        return [productOf(table, own, group, handle, options)];
      };
      for await (const row of open()) {
        const next = table.text(row, 'handle').toLowerCase();
        if (group.length > 0 && (next !== handle || next === '')) {
          yield* done();
          group = [];
        }
        handle = next;
        group.push(row);
      }
      yield* done();
    },
  };
}
