// Where an import's file comes from and what its columns are (DAT-001; P6-WP10): this platform's own
// format, or the product and customer exports of Shopify and WooCommerce. Each column of a file is
// read as one field; the platform's own names for it are known here, WooCommerce's in Persian too,
// since it translates them. The admin suggests this mapping and lets the merchant change it; the
// worker applies the same one, so both read a file alike. How a platform's rows become products and
// customers is the bulk module's (`apps/api/src/modules/bulk/domain`).

export const IMPORT_SOURCES = ['storebuilder', 'shopify', 'woocommerce'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/** The fields of the platform's own product CSV, and the column that holds each. */
export const PRODUCT_FIELD_COLUMNS = {
  handle: 'Handle',
  title: 'Title',
  description: 'Description',
  status: 'Status',
  vendor: 'Vendor',
  productType: 'Product Type',
  tags: 'Tags',
  seoTitle: 'SEO Title',
  seoDescription: 'SEO Description',
  option1Name: 'Option1 Name',
  option1Value: 'Option1 Value',
  option2Name: 'Option2 Name',
  option2Value: 'Option2 Value',
  option3Name: 'Option3 Name',
  option3Value: 'Option3 Value',
  sku: 'Variant SKU',
  barcode: 'Variant Barcode',
  price: 'Variant Price',
  compareAtPrice: 'Variant Compare At Price',
  cost: 'Variant Cost',
  taxable: 'Variant Taxable',
  requiresShipping: 'Variant Requires Shipping',
  weightGrams: 'Variant Weight (g)',
  inventoryTracked: 'Variant Inventory Tracked',
  inventoryPolicy: 'Variant Inventory Policy',
  lowStockThreshold: 'Variant Low Stock Threshold',
  variantImage: 'Variant Image',
  imageUrls: 'Image URLs',
  imageIds: 'Image IDs',
} as const;

/** The fields of the platform's own customer CSV that an import reads. */
export const CUSTOMER_FIELD_COLUMNS = {
  email: 'Email',
  firstName: 'First Name',
  lastName: 'Last Name',
  phone: 'Phone',
  language: 'Language',
  acceptsMarketing: 'Accepts Marketing',
  marketingConsentAt: 'Marketing Consent At',
  marketingConsentSource: 'Marketing Consent Source',
  tags: 'Tags',
  note: 'Note',
  addressFirstName: 'Address First Name',
  addressLastName: 'Address Last Name',
  company: 'Company',
  address1: 'Address 1',
  address2: 'Address 2',
  city: 'City',
  regionCode: 'Region Code',
  postalCode: 'Postal Code',
  countryCode: 'Country Code',
  addressPhone: 'Address Phone',
} as const;

/** What only another platform's product export says. */
const FOREIGN_PRODUCT_FIELDS = [
  'rowType',
  'rowId',
  'parent',
  'published',
  'visibility',
  'shortDescription',
  'categories',
  'salePrice',
  'saleStartsAt',
  'saleEndsAt',
  'taxStatus',
  'inStock',
  'inventoryTracker',
  'inventoryQuantity',
  'weightKg',
  'weightLb',
  'weightOz',
  'length',
  'width',
  'height',
  'imageUrl',
  'imagePosition',
  'imageAltText',
  'variantImageUrl',
  'giftCard',
  'featured',
] as const;

type OwnProductField = keyof typeof PRODUCT_FIELD_COLUMNS;
type OwnCustomerField = keyof typeof CUSTOMER_FIELD_COLUMNS;
export type ProductImportField = OwnProductField | (typeof FOREIGN_PRODUCT_FIELDS)[number];
/** What only another platform's customer export says. */
const FOREIGN_CUSTOMER_FIELDS = ['fullName', 'taxExempt', 'customerSince'] as const;
export type CustomerImportField = OwnCustomerField | (typeof FOREIGN_CUSTOMER_FIELDS)[number];
export type ImportField = ProductImportField | CustomerImportField;

/** Every field a column can be read as; which of them a source has: `importFields`. */
export const IMPORT_FIELDS = [
  ...new Set([
    ...Object.keys(PRODUCT_FIELD_COLUMNS),
    ...FOREIGN_PRODUCT_FIELDS,
    ...Object.keys(CUSTOMER_FIELD_COLUMNS),
    ...FOREIGN_CUSTOMER_FIELDS,
  ]),
] as readonly ImportField[];

export type MappedImportKind = 'product_import' | 'customer_import';

/** The names each source gives its columns; the first is the one its documentation uses. */
type Names = Readonly<Partial<Record<ImportField, readonly string[]>>>;

const namesOf = (columns: Readonly<Record<string, string>>): Names =>
  Object.fromEntries(Object.entries(columns).map(([field, name]) => [field, [name]]));

/** Shopify renamed its product columns; files with the older names are everywhere. */
const SHOPIFY_PRODUCTS: Names = {
  handle: ['URL handle', 'Handle'],
  title: ['Title'],
  description: ['Description', 'Body (HTML)', 'Body HTML', 'Body'],
  vendor: ['Vendor'],
  productType: ['Type', 'Custom Product Type', 'Standardized Product Type'],
  categories: ['Product category'],
  tags: ['Tags'],
  published: ['Published on online store', 'Published'],
  status: ['Status'],
  option1Name: ['Option1 name'],
  option1Value: ['Option1 value'],
  option2Name: ['Option2 name'],
  option2Value: ['Option2 value'],
  option3Name: ['Option3 name'],
  option3Value: ['Option3 value'],
  sku: ['SKU', 'Variant SKU'],
  barcode: ['Barcodes', 'Variant Barcodes', 'Barcode', 'Variant Barcode'],
  price: ['Price', 'Variant Price'],
  compareAtPrice: ['Compare-at price', 'Variant Compare At Price'],
  cost: ['Cost per item'],
  taxable: ['Charge tax', 'Variant Taxable'],
  requiresShipping: ['Requires shipping', 'Variant Requires Shipping'],
  weightGrams: ['Weight value (grams)', 'Variant Grams'],
  inventoryTracker: ['Inventory tracker', 'Variant Inventory Tracker'],
  inventoryQuantity: ['Inventory quantity', 'Variant Inventory Qty'],
  inventoryPolicy: ['Continue selling when out of stock', 'Variant Inventory Policy'],
  imageUrl: ['Product image URL', 'Image Src'],
  imagePosition: ['Image position'],
  imageAltText: ['Image alt text'],
  variantImageUrl: ['Variant image URL', 'Variant Image'],
  giftCard: ['Gift card'],
  seoTitle: ['SEO title'],
  seoDescription: ['SEO description'],
};

const SHOPIFY_CUSTOMERS: Names = {
  email: ['Email'],
  firstName: ['First Name'],
  lastName: ['Last Name'],
  phone: ['Phone'],
  acceptsMarketing: ['Accepts Email Marketing', 'Accepts Marketing'],
  tags: ['Tags'],
  note: ['Note'],
  company: ['Default Address Company', 'Company'],
  address1: ['Default Address Address1', 'Address1'],
  address2: ['Default Address Address2', 'Address2'],
  city: ['Default Address City', 'City'],
  regionCode: ['Default Address Province Code', 'Province Code'],
  postalCode: ['Default Address Zip', 'Zip'],
  countryCode: ['Default Address Country Code', 'Country Code'],
  addressPhone: ['Default Address Phone'],
  taxExempt: ['Tax Exempt'],
};

const WEIGHTS = {
  weightGrams: ['g', 'گرم'],
  weightKg: ['kg', 'کیلوگرم'],
  weightLb: ['lbs', 'lb', 'پوند'],
  weightOz: ['oz', 'اونس'],
} as const;

const weightNames = (field: keyof typeof WEIGHTS): string[] =>
  WEIGHTS[field].flatMap((unit) => [`Weight (${unit})`, `وزن (${unit})`]);

const LENGTH_UNITS = [
  'cm',
  'in',
  'm',
  'mm',
  'yd',
  'سانتیمتر',
  'سانتی‌متر',
  'اینچ',
  'متر',
  'میلی‌متر',
];
const lengthNames = (...names: string[]): string[] =>
  names.flatMap((name) => LENGTH_UNITS.map((unit) => `${name} (${unit})`));

/** WooCommerce writes its column names in the language of the site: English and Persian here. */
const WOOCOMMERCE_PRODUCTS: Names = {
  rowId: ['ID', 'شناسه'],
  rowType: ['Type', 'نوع'],
  sku: ['SKU', 'شناسه محصول'],
  barcode: ['GTIN, UPC, EAN, or ISBN', 'GTIN، UPC، EAN یا ISBN'],
  title: ['Name', 'نام'],
  published: ['Published', 'منتشر شده'],
  featured: ['Is featured?', 'آیا ویژه است؟'],
  visibility: ['Visibility in catalog', 'قابل مشاهده در کاتالوگ'],
  shortDescription: ['Short description', 'توضیح کوتاه'],
  description: ['Description', 'توضیحات'],
  saleStartsAt: ['Date sale price starts', 'تاریخ شروع فروش ویژه'],
  saleEndsAt: ['Date sale price ends', 'تاریخ پایان فروش ویژه'],
  taxStatus: ['Tax status', 'وضعیت مالیات'],
  inStock: ['In stock?', 'در انبار؟'],
  inventoryQuantity: ['Stock', 'انبار'],
  lowStockThreshold: ['Low stock amount', 'کمبود موجودی انبار'],
  inventoryPolicy: ['Backorders allowed?', 'پیش‌فروش مجاز است؟'],
  weightGrams: weightNames('weightGrams'),
  weightKg: weightNames('weightKg'),
  weightLb: weightNames('weightLb'),
  weightOz: weightNames('weightOz'),
  length: lengthNames('Length', 'درازا'),
  width: lengthNames('Width', 'پهنا'),
  height: lengthNames('Height', 'بلندا'),
  salePrice: ['Sale price', 'قیمت فروش ویژه'],
  price: ['Regular price', 'قیمت عادی'],
  categories: ['Categories', 'دسته‌ها'],
  tags: ['Tags', 'برچسب‌ها'],
  imageUrls: ['Images', 'تصاویر'],
  parent: ['Parent', 'مادر'],
  vendor: ['Brands', 'برندها'],
  // What the two common SEO plugins keep, when the export includes custom metadata.
  seoTitle: ['Meta: _yoast_wpseo_title', 'Meta: rank_math_title'],
  seoDescription: ['Meta: _yoast_wpseo_metadesc', 'Meta: rank_math_description'],
};

/** The customer report of WooCommerce, and the names its data has in every export plugin. */
const WOOCOMMERCE_CUSTOMERS: Names = {
  email: ['Email', 'ایمیل', 'billing_email', 'user_email'],
  fullName: ['Name', 'نام', 'billing_full_name'],
  firstName: ['first_name', 'billing_first_name', 'First Name'],
  lastName: ['last_name', 'billing_last_name', 'Last Name'],
  phone: ['Billing Phone', 'billing_phone', 'Phone'],
  addressPhone: ['Shipping Phone', 'shipping_phone'],
  company: ['billing_company'],
  address1: ['billing_address_1'],
  address2: ['billing_address_2'],
  city: ['City', 'شهر', 'billing_city'],
  regionCode: ['Region', 'منطقه', 'billing_state'],
  postalCode: ['Postal Code', 'کد پستی', 'billing_postcode'],
  countryCode: ['Country / Region', 'کشور / منطقه', 'billing_country'],
  note: ['customer_note'],
  customerSince: ['Sign Up', 'نام‌نویسی', 'date_registered', 'user_registered'],
};

const NAMES: Readonly<Record<ImportSource, Readonly<Record<MappedImportKind, Names>>>> = {
  storebuilder: {
    product_import: namesOf(PRODUCT_FIELD_COLUMNS),
    customer_import: namesOf(CUSTOMER_FIELD_COLUMNS),
  },
  shopify: { product_import: SHOPIFY_PRODUCTS, customer_import: SHOPIFY_CUSTOMERS },
  woocommerce: { product_import: WOOCOMMERCE_PRODUCTS, customer_import: WOOCOMMERCE_CUSTOMERS },
};

/** The fields a column of such a file can be read as, in the order the source has them. */
export function importFields(kind: MappedImportKind, source: ImportSource): readonly ImportField[] {
  // Verified boundary: the keys of `Names` are import fields.
  return Object.keys(NAMES[source][kind]) as ImportField[];
}

/** The fields without which no row can be read; one of each group is needed. */
export function requiredImportFields(
  kind: MappedImportKind,
  source: ImportSource,
): readonly ImportField[] {
  if (kind === 'customer_import') return ['email'];
  return source === 'woocommerce' ? ['rowType', 'title'] : ['handle'];
}

/** Column names compare without case, marks that are not seen, or how their spaces are written. */
function normal(name: string): string {
  return name
    .normalize('NFC')
    .replaceAll(/[\u200c-\u200f\ufeff]/gu, '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

/** `global` is where WooCommerce keeps the attribute: bookkeeping, read and not used. */
export type AttributePart = 'name' | 'values' | 'visible' | 'global';

/** WooCommerce numbers the columns of a product's attributes: any number of them. */
const ATTRIBUTES: readonly (readonly [RegExp, AttributePart])[] = [
  [/^(?:attribute (\d+) name|نام (\d+) صفت)$/u, 'name'],
  [/^(?:attribute (\d+) value\(s\)|مقدار\(های\) (\d+) صفت)$/u, 'values'],
  [/^(?:attribute (\d+) visible|نمایان بودن (\d+) صفت)$/u, 'visible'],
  [/^(?:attribute (\d+) global|صفت (\d+) سراسری)$/u, 'global'],
];

export interface ImportColumn {
  /** The column's name, as the file has it. */
  readonly name: string;
  /** What the column is read as; `null` when it is not read. */
  readonly field: ImportField | null;
  /** A numbered column of WooCommerce's attributes, which are read together. */
  readonly attribute: { readonly number: number; readonly part: AttributePart } | null;
  /** The merchant said so, rather than the name. */
  readonly isChosen: boolean;
}

function attributeOf(name: string): ImportColumn['attribute'] {
  for (const [pattern, part] of ATTRIBUTES) {
    const found = pattern.exec(name);
    if (found !== null) return { number: Number(found[1] ?? found[2]), part };
  }
  return null;
}

/** The merchant's choice for columns by their name in the file; `null` leaves a column out. */
export type ImportMapping = Readonly<Record<string, ImportField | null>>;

/**
 * What each column of the header is read as: the merchant's choice, and for the rest what the source
 * calls so. Of two columns with names of one field, the first the source prefers is read.
 */
export function importColumns(
  kind: MappedImportKind,
  source: ImportSource,
  header: readonly string[],
  mapping: ImportMapping = {},
): readonly ImportColumn[] {
  const chosen = new Map(Object.entries(mapping).map(([name, field]) => [normal(name), field]));
  const taken = new Set([...chosen.values()].filter((field) => field !== null));
  const names = header.map(normal);
  const suggested = new Map<number, ImportField>();
  for (const field of importFields(kind, source)) {
    if (taken.has(field)) continue;
    for (const alias of NAMES[source][kind][field] ?? []) {
      const at = names.findIndex(
        (name, index) => name === normal(alias) && !chosen.has(name) && !suggested.has(index),
      );
      if (at === -1) continue;
      suggested.set(at, field);
      break;
    }
  }
  return header.map((name, index) => {
    const key = names[index] ?? '';
    const picked = chosen.get(key);
    const attribute =
      kind === 'product_import' && source === 'woocommerce' && picked === undefined
        ? attributeOf(key)
        : null;
    return {
      name: name.trim(),
      field: picked === undefined ? (suggested.get(index) ?? null) : picked,
      attribute,
      isChosen: picked !== undefined,
    };
  });
}

/** Columns the platform writes and this one never reads, so they say nothing about the source. */
const KNOWN_ELSEWHERE: readonly string[] = ['orders count', 'total spent', 'created at'];

/**
 * The platform a file with this header comes from: its own format when every column is one of it,
 * otherwise the one that knows the most of the columns; `null` when none knows half of what it
 * would need to.
 */
export function detectImportSource(
  kind: MappedImportKind,
  header: readonly string[],
): ImportSource | null {
  const columns = header.map(normal).filter((name) => name !== '');
  if (columns.length === 0) return null;
  const known = (source: ImportSource): number =>
    importColumns(kind, source, columns).filter(
      ({ field, attribute }) => field !== null || attribute !== null,
    ).length;
  const isOwn = columns.every(
    (name) =>
      KNOWN_ELSEWHERE.includes(name) ||
      importColumns(kind, 'storebuilder', [name])[0]?.field !== null,
  );
  if (isOwn) return 'storebuilder';
  const needs = (source: ImportSource): boolean => {
    const fields = importColumns(kind, source, columns).map(({ field }) => field);
    return requiredImportFields(kind, source).every((field) => fields.includes(field));
  };
  const best = (['shopify', 'woocommerce'] as const)
    .filter(needs)
    .map((source) => ({ source, count: known(source) }))
    .sort((a, b) => b.count - a.count)[0];
  // An email column alone is everybody's.
  return best === undefined || best.count < 3 ? null : best.source;
}
