import { readFileSync } from 'node:fs';

import {
  importColumns,
  type ImportMapping,
  type ImportSource,
  type MappedImportKind,
} from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { CsvReader, type CsvRow } from '../../domain/csv.ts';
import type { ForeignProduct, ForeignProductOptions } from './foreign-products.ts';
import { ForeignTable, UnreadColumns } from './foreign-table.ts';
import { type ProductDraft, ProductGrouper, productHeader } from '../../domain/product-csv.ts';
import { shopifyProducts } from './shopify-products.ts';
import { wooCommerceProducts, wordpressSlug } from './woocommerce-products.ts';

const NOW = new Date('2026-12-10T10:00:00.000Z');
const OPTIONS: ForeignProductOptions = { amountsIn: 'currency', now: NOW };

const exported = (name: string): string =>
  readFileSync(new URL(`../../test-support/exports/${name}.csv`, import.meta.url), 'utf8');

type Read = ForeignProduct & { readonly draft: ProductDraft | null };

/** The products of a file, each also as the draft its rows are read as. */
async function read(
  source: Exclude<ImportSource, 'storebuilder'>,
  text: string,
  options: Partial<ForeignProductOptions> & { mapping?: ImportMapping } = {},
): Promise<Read[]> {
  const reader = new CsvReader();
  const [header, ...rows] = [...reader.push(text), ...reader.end()];
  const columns = importColumns(
    'product_import',
    source,
    header?.fields ?? [],
    options.mapping ?? {},
  );
  const layer = (source === 'shopify' ? shopifyProducts : wooCommerceProducts)(columns, {
    ...OPTIONS,
    ...options,
  });
  const own = productHeader(layer.columns);
  if (!own.ok) throw new Error(own.error);
  async function* open(): AsyncGenerator<CsvRow> {
    await Promise.resolve();
    yield* rows;
  }
  const products: Read[] = [];
  for await (const product of layer.products(open)) {
    const grouper = new ProductGrouper(own.value, 2);
    const drafts = [...product.rows.flatMap((row) => grouper.push(row)), ...grouper.end()];
    expect(drafts.length).toBeLessThanOrEqual(1);
    expect(drafts.flatMap(({ issues }) => issues)).toEqual([]);
    products.push({ ...product, draft: drafts[0] ?? null });
  }
  return products;
}

const draftOf = (products: readonly Read[], handle: string): Read & { draft: ProductDraft } => {
  const found = products.find((product) => product.handle === handle);
  if (found === undefined || found.draft === null) throw new Error(`No product ${handle}`);
  return { ...found, draft: found.draft };
};

/** One product row of WooCommerce, by column. */
const woo = (...rows: Readonly<Record<string, string>>[]): string => {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const cell = (text: string) => `"${text.replaceAll('"', '""')}"`;
  return [columns, ...rows.map((row) => columns.map((column) => row[column] ?? ''))]
    .map((record) => record.map(cell).join(','))
    .join('\n');
};

describe('a product export of Shopify (P6.10.1)', () => {
  it('becomes a product with its options, variants, prices and stock', async () => {
    const shirt = draftOf(await read('shopify', exported('shopify-products')), 'linen-shirt');
    expect(shirt.draft).toMatchObject({
      title: 'Linen Shirt',
      descriptionHtml: '<p>Washed linen, <strong>loose</strong> fit.</p>',
      status: 'active',
      vendor: 'Harbor',
      productType: 'Shirts',
      tags: ['summer', 'linen'],
      seoTitle: 'Linen shirt for summer',
      seoDescription: 'A light shirt of washed linen.',
      options: [
        { name: 'Size', values: ['S', 'M', 'L'] },
        { name: 'Color', values: ['Sand', 'Navy'] },
      ],
    });
    expect(shirt.draft.variants[0]).toEqual({
      line: 2,
      sku: 'LS-S-SA',
      barcode: '4006381333931',
      optionValues: ['S', 'Sand'],
      priceAmount: 4_900,
      compareAtAmount: 5_900,
      costAmount: 2_150,
      taxable: true,
      requiresShipping: true,
      weightGrams: 210,
      inventoryTracked: true,
      inventoryPolicy: 'deny',
      image: 3,
    });
    expect(shirt.draft.variants[2]).toMatchObject({ inventoryPolicy: 'continue', image: null });
    // What it owes is none on hand.
    expect(shirt.onHand).toEqual([14, 0, 3]);
    expect(shirt.rowCount).toBe(4);
  });

  it('puts its images in their order, with their texts', async () => {
    const shirt = draftOf(await read('shopify', exported('shopify-products')), 'linen-shirt');
    expect(shirt.draft.images?.map(({ url }) => url)).toEqual([
      'https://cdn.example.com/linen-front.jpg?v=1',
      'https://cdn.example.com/linen-back.jpg',
      'https://cdn.example.com/linen-sand.jpg',
      'https://cdn.example.com/linen-detail.jpg',
    ]);
    expect(shirt.altTexts).toEqual([
      'The shirt from the front',
      'The shirt from the back',
      'Sand',
      'A button',
    ]);
  });

  it('has no options where Shopify wrote its default one, and no price above the same price', async () => {
    const mug = draftOf(await read('shopify', exported('shopify-products')), 'enamel-mug');
    expect(mug.draft.options).toEqual([]);
    expect(mug.draft.descriptionHtml).toBe('<p>Holds 350 ml.</p>');
    expect(mug.draft.variants).toEqual([
      expect.objectContaining({
        priceAmount: 1_400,
        compareAtAmount: null,
        inventoryTracked: false,
        taxable: false,
      }),
    ]);
    expect(mug.onHand).toEqual([null]);
  });

  it('keeps what was not shown from being shown, and refuses gift cards', async () => {
    const products = await read('shopify', exported('shopify-products'));
    expect(draftOf(products, 'old-poster').draft.status).toBe('archived');
    expect(products.at(-1)).toMatchObject({
      handle: 'gift-card',
      rows: [],
      refusal: { line: 8, field: 'giftCard' },
    });
    const hidden = await read(
      'shopify',
      'URL handle,Title,Published on online store,Status\na,A,FALSE,Active\nb,B,TRUE,Unlisted\nc,C,TRUE,Active',
    );
    expect(hidden.map(({ draft }) => draft?.status)).toEqual(['draft', 'draft', 'active']);
  });

  it('reads the newer column names, and the first of several barcodes', async () => {
    const [shirt] = await read(
      'shopify',
      'Title,URL handle,Variant Barcodes,Price,Weight value (grams)\nTee,Tee,"ean:4006381333931; upc:036000291452",19.99,150',
    );
    expect(shirt?.draft).toMatchObject({
      handle: 'tee',
      variants: [{ barcode: '4006381333931', priceAmount: 1_999, weightGrams: 150 }],
    });
    expect(shirt?.notices).toEqual([expect.objectContaining({ line: 2, field: 'barcode' })]);
  });

  it('leaves alone what the file has no column for', async () => {
    const [only] = await read('shopify', 'Handle,Variant Price\nmug,9');
    expect(Object.keys(only?.draft ?? {}).sort()).toEqual([
      'handle',
      'issues',
      'lines',
      'rowCount',
      'variants',
    ]);
    expect(only?.draft?.variants).toEqual([{ line: 2, priceAmount: 900 }]);
  });

  it('refuses rows without a handle, and a product in two places', async () => {
    const products = await read('shopify', 'Handle,Title\n,A\na,A\nb,B\na,A');
    expect(products.map(({ handle, refusal }) => [handle, refusal?.line ?? null])).toEqual([
      ['', 2],
      ['a', null],
      ['b', null],
      ['a', 5],
    ]);
  });
});

describe('a product export of WooCommerce (P6.10.1)', () => {
  it('puts variations together with their product, wherever they stand', async () => {
    const products = await read('woocommerce', exported('woocommerce-products'));
    const tee = draftOf(products, 'café-t-shirt');
    expect(tee.draft).toMatchObject({
      title: 'Café T-Shirt',
      descriptionHtml:
        '<p>Soft cotton.</p><p>Made in Porto.</p><ul><li><strong>Length (cm):</strong> 24</li>' +
        '<li><strong>Width (cm):</strong> 18</li><li><strong>Height (cm):</strong> 2</li></ul>',
      status: 'active',
      vendor: 'Harbor',
      productType: 'T-shirts',
      tags: ['cotton', 'basic', 'Clothing', 'T-shirts', 'Summer'],
      // A pattern of the SEO plugin is no title.
      seoTitle: null,
      options: [
        { name: 'Color', values: ['Blue', 'Red'] },
        { name: 'Size', values: ['S', 'M'] },
      ],
    });
    expect(tee.draft.images?.map(({ url }) => url)).toEqual([
      'https://old.example.com/tee.jpg',
      'https://old.example.com/tee-back.jpg',
      'https://old.example.com/tee-blue.jpg',
    ]);
    expect(tee.rowCount).toBe(4);
  });

  it('makes a variant of each value a variation stood for, with one quantity', async () => {
    const products = await read('woocommerce', exported('woocommerce-products'));
    const { draft, onHand, notices } = draftOf(products, 'café-t-shirt');
    expect(
      draft.variants.map(({ optionValues, sku, priceAmount, compareAtAmount, weightGrams }) => [
        optionValues?.join('/'),
        sku,
        priceAmount,
        compareAtAmount,
        weightGrams,
      ]),
    ).toEqual([
      ['Blue/S', 'tee-blue-s', 2_500, null, 200],
      ['Red/S', 'tee-red', 2_000, 2_500, 250],
      ['Red/M', 'tee-red', 2_000, 2_500, 250],
    ]);
    // The red ones were out of stock without being counted.
    expect(onHand).toEqual([7, 0, 0]);
    expect(notices.map(({ line, field }) => [line, field])).toEqual([
      [8, 'published'],
      [7, null],
    ]);
  });

  it('reads a simple product: its sale, line breaks, attributes and stock', async () => {
    const products = await read('woocommerce', exported('woocommerce-products'));
    const { draft, onHand, oldPath } = draftOf(products, 'enamel-mug');
    expect(draft).toMatchObject({
      descriptionHtml:
        '<p>Holds 350 ml.<br>Dishwasher safe.</p><p>Made to last.</p>' +
        '<ul><li><strong>Material:</strong> Steel</li></ul>',
      seoTitle: 'The mug that lasts',
      tags: ['Kitchen', 'featured'],
      options: [],
      variants: [
        {
          barcode: '4006381333931',
          priceAmount: 950,
          compareAtAmount: 125_000,
          weightGrams: 310,
          lowStockThreshold: 3,
          inventoryTracked: true,
        },
      ],
    });
    expect(onHand).toEqual([12]);
    expect(oldPath).toBe('/product/enamel-mug');
  });

  it('refuses groups and variations without their product; keeps what is virtual from shipping', async () => {
    const products = await read('woocommerce', exported('woocommerce-products'));
    expect(draftOf(products, 'workshop').draft.variants).toEqual([
      expect.objectContaining({ requiresShipping: false, taxable: false, inventoryTracked: false }),
    ]);
    expect(
      products
        .filter(({ refusal }) => refusal !== null)
        .map(({ handle, firstLine }) => [handle, firstLine]),
    ).toEqual([
      ['kitchen-set', 5],
      ['ghost', 10],
    ]);
  });

  it('numbers a second product of a name, as WordPress did, and has it as a draft without a price', async () => {
    const products = await read('woocommerce', exported('woocommerce-products'));
    const second = draftOf(products, 'enamel-mug-2');
    expect(second.oldPath).toBe('/product/enamel-mug-2');
    expect(second.draft.status).toBe('draft');
    expect(second.draft.variants[0]).toMatchObject({ inventoryPolicy: 'continue' });
    expect(second.notices).toEqual([expect.objectContaining({ field: 'price' })]);
  });

  it('reads toman as ten rials each, in Persian digits and columns too', async () => {
    const [lamp] = await read(
      'woocommerce',
      woo({
        نوع: 'simple',
        نام: 'چراغ مطالعه',
        'قیمت عادی': '۱۵۰۰۰۰',
        'وزن (کیلوگرم)': '۱٫۵',
        تصاویر: 'https://old.example.com/چراغ ۱.jpg',
      }),
      { amountsIn: 'toman' },
    );
    expect(lamp).toMatchObject({ handle: 'چراغ-مطالعه', oldPath: '/product/چراغ-مطالعه' });
    // 1,500,000 rials.
    expect(lamp?.draft?.variants).toEqual([
      expect.objectContaining({ priceAmount: 150_000_000, weightGrams: 1_500 }),
    ]);
    expect(lamp?.draft?.images?.[0]?.url).toBe('https://old.example.com/چراغ%20۱.jpg');
  });

  it('has a sale only while it is on, and says when it ends', async () => {
    const sale = { Type: 'simple', 'Regular price': '10', 'Sale price': '8' };
    const products = await read(
      'woocommerce',
      woo(
        { ...sale, Name: 'Now', 'Date sale price ends': '2026-12-10' },
        { ...sale, Name: 'Later', 'Date sale price starts': '2027-01-01' },
        { ...sale, Name: 'Past', 'Date sale price ends': '2026-12-09' },
      ),
    );
    expect(
      products.map(({ handle, draft, notices }) => [
        handle,
        draft?.variants[0]?.priceAmount,
        draft?.variants[0]?.compareAtAmount,
        notices.map(({ field }) => field),
      ]),
    ).toEqual([
      ['now', 800, 1_000, ['saleEndsAt']],
      ['later', 1_000, null, ['salePrice']],
      ['past', 1_000, null, []],
    ]);
  });

  it('puts a quantity the variations shared on the first of them', async () => {
    const shared = { Type: 'variation', Parent: 'id:7', Stock: 'parent', 'Regular price': '5' };
    const attribute = 'Attribute 1 name';
    const value = 'Attribute 1 value(s)';
    const [cup] = await read(
      'woocommerce',
      woo(
        {
          ID: '7',
          Type: 'variable',
          Name: 'Cup',
          Stock: '9',
          [attribute]: 'Size',
          [value]: 'S, L',
        },
        { ...shared, [attribute]: 'Size', [value]: 'S' },
        { ...shared, [attribute]: 'Size', [value]: 'L' },
      ),
    );
    expect(cup?.onHand).toEqual([9, 0]);
    expect(cup?.notices).toEqual([expect.objectContaining({ field: 'inventoryQuantity' })]);
  });

  it('refuses a product whose variations differ by more than three attributes', async () => {
    const four = Object.fromEntries(
      [1, 2, 3, 4].flatMap((n) => [
        [`Attribute ${String(n)} name`, `A${String(n)}`],
        [`Attribute ${String(n)} value(s)`, 'x'],
      ]),
    );
    const [refusal] = await read(
      'woocommerce',
      woo(
        { SKU: 'p', Type: 'variable', Name: 'P', ...four },
        { Type: 'variation', Parent: 'P', 'Regular price': '1', ...four },
      ),
    );
    expect(refusal?.refusal?.message).toBe(
      'Its variations differ by 4 attributes; a product has at most 3 options.',
    );
  });

  it.each([
    ['Café T-Shirt!', 'cafe-t-shirt'],
    ['  Rock & Roll – Live ', 'rock-roll-live'],
    ['چراغ مطالعه', 'چراغ-مطالعه'],
  ])('takes %j to have been at %j', (title, slug) => {
    expect(wordpressSlug(title)).toBe(slug);
  });
});

describe('what the merchant maps by hand (P6.10.2)', () => {
  it('is read as they say, and told by the name of their column', async () => {
    const text = 'Handle,Title,Hersteller\nmug,Mug,Harbor';
    const [mug] = await read('shopify', text, { mapping: { Hersteller: 'vendor', Title: null } });
    expect(mug?.draft?.vendor).toBe('Harbor');
    expect(mug?.draft).not.toHaveProperty('title');
    const table = new ForeignTable(
      importColumns('product_import', 'shopify', ['Handle', 'Hersteller'], {
        Hersteller: 'vendor',
      }),
    );
    expect(table.problem({ line: 2, field: 'vendor', message: 'x' }).column).toBe('Hersteller');
  });
});

/**
 * What of a file is read: of the cells that say something about a product, the share whose column
 * is. Left out of the count are empty cells, settings left as they were and the old shop's
 * bookkeeping (`UnreadColumns`), none of which a merchant would miss.
 */
function coverageOf(
  kind: MappedImportKind,
  source: Exclude<ImportSource, 'storebuilder'>,
  text: string,
): number {
  const reader = new CsvReader();
  const [header, ...rows] = [...reader.push(text), ...reader.end()];
  const columns = importColumns(kind, source, header?.fields ?? []);
  let [read, lost] = [0, 0];
  for (const row of rows) {
    for (const [index, column] of columns.entries()) {
      if ((row.fields[index] ?? '') === '') continue;
      const alone = new UnreadColumns([column]);
      alone.see({ line: row.line, fields: [row.fields[index] ?? ''] });
      if (alone.problems(1).length > 0) lost += 1;
      else if (column.field !== null) read += 1;
    }
  }
  return read / (read + lost);
}

describe('how much of a file is carried over (Verify of P6-WP10)', () => {
  it.each(['shopify', 'woocommerce'] as const)('is at least 95%% for %s', (source) => {
    for (const [kind, name] of [
      ['product_import', 'products'],
      ['customer_import', 'customers'],
    ] as const) {
      expect(coverageOf(kind, source, exported(`${source}-${name}`))).toBeGreaterThanOrEqual(0.95);
    }
  });

  it('is told column by column, for those that say something', () => {
    const unread = new UnreadColumns(
      importColumns('product_import', 'woocommerce', [
        'Name',
        'Purchase note',
        'Upsells',
        'Meta: _internal',
        'Attribute 1 global',
      ]),
    );
    unread.see({ line: 2, fields: ['Mug', 'Thank you', '', 'x', '1'] });
    expect(unread.problems(1)).toEqual([
      {
        line: 1,
        column: 'Purchase note',
        message: 'Not carried over: this column is not read.',
      },
    ]);
  });
});
