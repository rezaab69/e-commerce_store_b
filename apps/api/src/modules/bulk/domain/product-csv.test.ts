import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { CsvReader, csvRecord } from './csv.ts';
import {
  PRODUCT_COLUMNS,
  type ProductDraft,
  ProductGrouper,
  productHeader,
  productRecords,
} from './product-csv.ts';

const MEDIA = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e01' as Uuid;

/** Every draft of the CSV text, read with the header it starts with. */
function draftsOf(text: string, exponent = 2): ProductDraft[] {
  const reader = new CsvReader();
  const [first, ...data] = [...reader.push(text), ...reader.end()];
  if (first === undefined) throw new Error('no header');
  const header = productHeader(first.fields);
  if (!header.ok) throw new Error(header.error);
  const grouper = new ProductGrouper(header.value, exponent);
  return [...data.flatMap((row) => grouper.push(row)), ...grouper.end()];
}

const csv = (...records: string[][]): string => records.map((record) => csvRecord(record)).join('');

describe('the product CSV header', () => {
  it('accepts the template’s columns in any order and case', () => {
    expect(productHeader([...PRODUCT_COLUMNS]).ok).toBe(true);
    expect(productHeader(['title', ' HANDLE ']).ok).toBe(true);
  });

  it('needs a handle, and refuses unknown or repeated columns', () => {
    expect(productHeader(['Title'])).toMatchObject({ ok: false });
    expect(productHeader(['Handle', 'Colour'])).toMatchObject({
      ok: false,
      error: expect.stringContaining('Colour') as string,
    });
    expect(productHeader(['Handle', 'Title', 'title'])).toMatchObject({ ok: false });
    expect(productHeader(['Handle', 'Option1 Name'])).toMatchObject({ ok: false });
  });
});

describe('product rows', () => {
  it('groups consecutive rows of a handle into one product with its options and variants', () => {
    const [shirt, mug, ...rest] = draftsOf(
      csv(
        [
          'Handle',
          'Title',
          'Status',
          'Tags',
          'Option1 Name',
          'Option1 Value',
          'Option2 Name',
          'Option2 Value',
          'Variant SKU',
          'Variant Price',
        ],
        [
          'linen-shirt',
          'Linen Shirt',
          'active',
          'summer, linen',
          'Size',
          'S',
          'Color',
          'Red',
          'LS-S',
          '25',
        ],
        ['linen-shirt', '', '', '', '', 'M', '', 'Red', 'LS-M', '27.5'],
        ['Mug', 'Mug', '', '', '', '', '', '', 'MUG', '9'],
      ),
    );
    expect(rest).toEqual([]);
    expect(shirt).toMatchObject({
      handle: 'linen-shirt',
      lines: { first: 2, last: 3 },
      title: 'Linen Shirt',
      status: 'active',
      tags: ['summer', 'linen'],
      options: [
        { name: 'Size', values: ['S', 'M'] },
        { name: 'Color', values: ['Red'] },
      ],
      variants: [
        { line: 2, sku: 'LS-S', optionValues: ['S', 'Red'], priceAmount: 2500 },
        { line: 3, sku: 'LS-M', optionValues: ['M', 'Red'], priceAmount: 2750 },
      ],
      issues: [],
    });
    expect(mug).toMatchObject({
      handle: 'mug',
      options: [],
      variants: [{ optionValues: [], priceAmount: 900 }],
    });
  });

  it('leaves out what the file has no column for, and clears what it has empty', () => {
    const [product] = draftsOf(
      csv(
        ['Handle', 'Vendor', 'Variant Compare At Price', 'Variant Taxable'],
        ['lamp', '', '', ''],
      ),
    );
    expect(product).toMatchObject({ vendor: null, variants: [{ compareAtAmount: null }] });
    expect(product).not.toHaveProperty('title');
    expect(product).not.toHaveProperty('options');
    expect(product?.variants[0]).not.toHaveProperty('taxable');
    expect(product?.variants[0]).not.toHaveProperty('optionValues');
  });

  it('reads yes and no, whole numbers, the policy and the variant’s image', () => {
    const [product] = draftsOf(
      csv(
        [
          'Handle',
          'Image URLs',
          'Image IDs',
          'Variant Taxable',
          'Variant Weight (g)',
          'Variant Inventory Policy',
          'Variant Image',
        ],
        [
          'lamp',
          'https://a.test/1.png  https://a.test/2.png',
          encodeTypeId(ID_PREFIXES.media, MEDIA),
          'no',
          '1200',
          'continue',
          '2',
        ],
      ),
    );
    expect(product).toMatchObject({
      images: [
        { url: 'https://a.test/1.png', id: MEDIA },
        { url: 'https://a.test/2.png', id: null },
      ],
      variants: [{ taxable: false, weightGrams: 1200, inventoryPolicy: 'continue', image: 2 }],
      issues: [],
    });
  });

  it('reports each value it cannot read, with its line and column', () => {
    const [product] = draftsOf(
      csv(
        ['Handle', 'Status', 'Variant Price', 'Variant Taxable', 'Variant Image', 'Image IDs'],
        ['lamp', 'live', '12.345', 'maybe', '1', 'med_nope'],
        ['lamp', '', '-1', '', '', ''],
      ),
    );
    expect(product?.issues).toEqual([
      expect.objectContaining({ line: 2, column: 'Status' }),
      expect.objectContaining({ line: 2, column: 'Image IDs' }),
      expect.objectContaining({ line: 2, column: 'Variant Price' }),
      expect.objectContaining({ line: 2, column: 'Variant Taxable' }),
      expect.objectContaining({ line: 2, column: 'Variant Image' }),
      expect.objectContaining({ line: 3, column: 'Variant Price' }),
    ]);
  });

  it('refuses a row without a handle, and a product whose rows are apart', () => {
    const drafts = draftsOf(
      csv(['Handle', 'Title'], ['a', 'A'], ['', 'Lost'], ['b', 'B'], ['a', 'A again']),
    );
    expect(drafts.map(({ handle, issues }) => [handle, issues.map(({ code }) => code)])).toEqual([
      ['a', []],
      ['', ['required']],
      ['b', []],
      ['a', ['not_together']],
    ]);
  });

  it('needs a value for each option the product names, and no other', () => {
    const [product] = draftsOf(
      csv(
        ['Handle', 'Option1 Name', 'Option1 Value', 'Option2 Name', 'Option2 Value'],
        ['tee', 'Size', 'S', '', 'Red'],
        ['tee', '', '', '', ''],
      ),
    );
    expect(product?.issues.map(({ line, column, code }) => [line, column, code])).toEqual([
      [2, 'Option2 Value', 'unexpected'],
      [3, 'Option1 Value', 'required'],
    ]);
  });

  it('takes back the escape of a cell that looks like a formula', () => {
    const [product] = draftsOf(csv(['Handle', 'Title'], ['x', "'=SUM(A1)"]));
    expect(product?.title).toBe('=SUM(A1)');
  });

  it('can skip the rows of products already imported, and still knows their handles', () => {
    const text = csv(['Handle'], ['a'], ['b'], ['a']);
    const [first, ...data] = new CsvReader().push(text);
    const header = productHeader(first?.fields ?? []);
    if (!header.ok) throw new Error(header.error);
    const grouper = new ProductGrouper(header.value, 2);
    const [skipped, ...rest] = data;
    if (skipped === undefined) throw new Error('no rows');
    grouper.skip(skipped);
    const drafts = [...rest.flatMap((row) => grouper.push(row)), ...grouper.end()];
    expect(drafts.map(({ handle, issues }) => [handle, issues.length])).toEqual([
      ['b', 0],
      ['a', 1],
    ]);
  });
});

describe('product records for an export', () => {
  const product = {
    handle: 'linen-shirt',
    title: '=cmd',
    descriptionHtml: '<p>Soft, light.</p>',
    status: 'active' as const,
    vendor: 'Acme',
    productType: null,
    tags: ['summer', 'linen'],
    seoTitle: null,
    seoDescription: null,
    options: [{ name: 'Size', values: ['S', 'M'] }],
    images: [{ id: MEDIA, url: 'https://img.test/a.png' }],
    variants: [
      {
        optionValues: ['S'],
        sku: 'LS-S',
        barcode: null,
        priceAmount: 2500,
        compareAtAmount: 3000,
        costAmount: null,
        taxable: true,
        requiresShipping: true,
        weightGrams: 200,
        inventoryTracked: true,
        inventoryPolicy: 'deny' as const,
        lowStockThreshold: null,
        mediaId: MEDIA,
      },
      {
        optionValues: ['M'],
        sku: '-M',
        barcode: null,
        priceAmount: 2500,
        compareAtAmount: null,
        costAmount: null,
        taxable: true,
        requiresShipping: true,
        weightGrams: null,
        inventoryTracked: false,
        inventoryPolicy: 'continue' as const,
        lowStockThreshold: 5,
        mediaId: null,
      },
    ],
  };

  it('writes one row per variant, the product’s fields on the first, formulas escaped', () => {
    const records = productRecords(product, 2);
    const at = (row: number, column: string): string | undefined =>
      records[row]?.[PRODUCT_COLUMNS.indexOf(column as (typeof PRODUCT_COLUMNS)[number])];

    expect(records).toHaveLength(2);
    expect(at(0, 'Title')).toBe("'=cmd");
    expect(at(0, 'Tags')).toBe('summer, linen');
    expect(at(0, 'Variant Price')).toBe('25.00');
    expect(at(0, 'Variant Image')).toBe('1');
    expect(at(0, 'Image IDs')).toBe(encodeTypeId(ID_PREFIXES.media, MEDIA));
    expect(at(1, 'Title')).toBe('');
    expect(at(1, 'Variant SKU')).toBe("'-M");
    expect(at(1, 'Variant Inventory Tracked')).toBe('false');
  });

  it('reads back as the same product (round trip)', () => {
    const text = csvRecord(PRODUCT_COLUMNS) + productRecords(product, 2).map(csvRecord).join('');
    const [draft] = draftsOf(text);
    expect(draft).toMatchObject({
      handle: 'linen-shirt',
      title: '=cmd',
      descriptionHtml: '<p>Soft, light.</p>',
      tags: ['summer', 'linen'],
      productType: null,
      options: product.options,
      images: [{ id: MEDIA, url: 'https://img.test/a.png' }],
      variants: [
        { sku: 'LS-S', priceAmount: 2500, compareAtAmount: 3000, weightGrams: 200, image: 1 },
        {
          sku: '-M',
          inventoryTracked: false,
          inventoryPolicy: 'continue',
          lowStockThreshold: 5,
          image: null,
        },
      ],
      issues: [],
    });
  });
});
