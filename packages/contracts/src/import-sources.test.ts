import { describe, expect, it } from 'vitest';

import {
  detectImportSource,
  IMPORT_FIELDS,
  IMPORT_SOURCES,
  importColumns,
  importFields,
  requiredImportFields,
} from './import-sources.ts';
import { CUSTOMER_CSV_COLUMNS, PRODUCT_CSV_COLUMNS } from './bulk.ts';

const SHOPIFY_OLD =
  'Handle,Title,Body (HTML),Vendor,Type,Tags,Published,Option1 Name,Option1 Value,Variant SKU,Variant Grams,Variant Inventory Qty,Variant Price,Image Src,Image Position,Status'.split(
    ',',
  );
const SHOPIFY_NEW =
  'Title,URL handle,Description,Vendor,Type,Published on online store,SKU,Option1 name,Option1 value,Price,Weight value (grams),Product image URL'.split(
    ',',
  );
const WOO =
  'ID,Type,SKU,Name,Published,Description,Stock,Weight (kg),Regular price,Categories,Images,Parent,Attribute 1 name,Attribute 1 value(s),Attribute 1 visible,Meta: x'.split(
    ',',
  );
const WOO_FA =
  'شناسه,نوع,شناسه محصول,نام,منتشر شده,وزن (کیلوگرم),قیمت عادی,نام 2 صفت,مقدار(های) 2 صفت'.split(
    ',',
  );

const fields = (...args: Parameters<typeof importColumns>) =>
  importColumns(...args).map(({ field }) => field);

describe('where a file comes from (DAT-001)', () => {
  it.each([
    ['the platform itself', [...PRODUCT_CSV_COLUMNS], 'storebuilder'],
    ['Shopify, with its older names', SHOPIFY_OLD, 'shopify'],
    ['Shopify, with its newer names', SHOPIFY_NEW, 'shopify'],
    ['WooCommerce', WOO, 'woocommerce'],
    ['WooCommerce in Persian', WOO_FA, 'woocommerce'],
    ['nowhere it knows', ['Artikel', 'Preis'], null],
    ['an empty file', [''], null],
  ] as const)('tells a product file of %s', (_name, header, source) => {
    expect(detectImportSource('product_import', header)).toBe(source);
  });

  it.each([
    [[...CUSTOMER_CSV_COLUMNS], 'storebuilder'],
    [['First Name', 'Last Name', 'Email', 'Accepts Email Marketing', 'Tax Exempt'], 'shopify'],
    [['Name', 'Username', 'Last Active', 'Email', 'Country / Region', 'City'], 'woocommerce'],
    [['Email', 'Newsletter'], null],
  ] as const)('tells a customer file with %j', (header, source) => {
    expect(detectImportSource('customer_import', header)).toBe(source);
  });
});

describe('what its columns are', () => {
  it('knows both names Shopify gives a column', () => {
    expect(fields('product_import', 'shopify', ['Body (HTML)', 'Variant Grams'])).toEqual([
      'description',
      'weightGrams',
    ]);
    expect(fields('product_import', 'shopify', SHOPIFY_NEW)).not.toContain(null);
  });

  it('reads WooCommerce’s columns in Persian, its unit of weight and its attributes', () => {
    const columns = importColumns('product_import', 'woocommerce', WOO_FA);
    expect(columns.map(({ field }) => field).slice(0, 7)).toEqual([
      'rowId',
      'rowType',
      'sku',
      'title',
      'published',
      'weightKg',
      'price',
    ]);
    expect(columns.at(-2)?.attribute).toEqual({ number: 2, part: 'name' });
    expect(columns.at(-1)?.attribute).toEqual({ number: 2, part: 'values' });
  });

  it('leaves out what it does not know', () => {
    expect(fields('product_import', 'woocommerce', ['Meta: x', 'Purchase note'])).toEqual([
      null,
      null,
    ]);
  });

  it('follows the merchant’s choice, by the name case aside', () => {
    expect(
      fields('product_import', 'shopify', ['Handle', 'Variant SKU', 'Artikelnummer', 'Vendor'], {
        artikelnummer: 'sku',
        Vendor: null,
      }),
    ).toEqual(['handle', null, 'sku', null]);
  });

  it('reads one column for a field: the name the source prefers', () => {
    expect(fields('customer_import', 'woocommerce', ['billing_email', 'Email'])).toEqual([
      null,
      'email',
    ]);
  });

  it.each(IMPORT_SOURCES)('has only known fields for %s, the needed ones included', (source) => {
    for (const kind of ['product_import', 'customer_import'] as const) {
      const of = importFields(kind, source);
      expect(IMPORT_FIELDS).toEqual(expect.arrayContaining([...of]));
      expect(of).toEqual(expect.arrayContaining([...requiredImportFields(kind, source)]));
    }
  });
});
