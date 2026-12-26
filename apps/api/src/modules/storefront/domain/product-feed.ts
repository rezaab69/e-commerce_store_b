// The products of a store for a shopping or social catalog (MKT-002; P6.5.4): RSS 2.0 with Google's
// `g:` attributes, which Meta reads as well. One item for each variant, grouped by its product. A
// variant without an image is left out: both channels refuse it, and count refusals against the
// shop.
import { type CurrencyCode, decimalAmount, money } from '@sb/core';

export type FeedChannel = 'google' | 'meta';

export interface FeedShop {
  readonly name: string;
  /** `https://shop.example`, without a slash. */
  readonly origin: string;
  readonly currency: CurrencyCode;
}

export interface FeedItem {
  readonly id: string;
  readonly groupId: string;
  readonly title: string;
  readonly variantTitle: string;
  readonly hasVariants: boolean;
  readonly descriptionHtml: string;
  readonly handle: string;
  readonly images: readonly string[];
  readonly available: boolean;
  readonly priceAmount: number;
  /** Only a former price that is higher. */
  readonly formerAmount: number | null;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly sku: string | null;
  readonly barcode: string | null;
  readonly weightGrams: number | null;
}

/** As long as both channels take. */
const TITLE_MAX = 150;
const DESCRIPTION_MAX = 5_000;
const IMAGES_MAX = 10;

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
};

/** Text for an XML element: escaped, without the control characters XML cannot hold. */
function xmlText(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex -- the characters XML 1.0 does not allow
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replace(/[&<>"]/g, (character) => ENTITIES[character] ?? character)
  );
}

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** The words of a description, which the editor wrote as sanitized HTML. */
export function feedText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, decimal, hex, name) => {
      if (typeof name === 'string') return NAMED[name.toLowerCase()] ?? whole;
      const code = typeof decimal === 'string' ? Number(decimal) : parseInt(String(hex), 16);
      return code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function cut(text: string, length: number): string {
  const characters = Array.from(text);
  return characters.length <= length ? text : `${characters.slice(0, length - 1).join('')}…`;
}

/** Whether the barcode is a GTIN: 8, 12, 13 or 14 digits, the last of which checks the others. */
export function isGtin(barcode: string): boolean {
  if (!/^(?:\d{8}|\d{12,14})$/.test(barcode)) return false;
  const digits = Array.from(barcode, Number);
  const check = digits.pop();
  const sum = digits.toReversed().reduce((total, digit, i) => total + digit * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === check;
}

const AVAILABILITY: Readonly<Record<FeedChannel, readonly [string, string]>> = {
  google: ['in_stock', 'out_of_stock'],
  meta: ['in stock', 'out of stock'],
};

/** The item of a variant; `null` when the channel would refuse it. */
export function feedItem(item: FeedItem, shop: FeedShop, channel: FeedChannel): string | null {
  const [image, ...others] = item.images;
  if (image === undefined) return null;
  const amount = (value: number) =>
    `${decimalAmount(money(value, shop.currency))} ${shop.currency}`;
  const title = item.hasVariants ? `${item.title} – ${item.variantTitle}` : item.title;
  const gtin = item.barcode !== null && isGtin(item.barcode) ? item.barcode : null;
  const isIdentified = gtin !== null || (item.vendor !== null && item.sku !== null);
  const [inStock, outOfStock] = AVAILABILITY[channel];
  const link = `${shop.origin}/products/${encodeURIComponent(item.handle)}`;
  const fields: readonly (readonly [string, string | null])[] = [
    ['g:id', item.id],
    ['g:item_group_id', item.hasVariants ? item.groupId : null],
    ['g:title', cut(title, TITLE_MAX)],
    ['g:description', cut(feedText(item.descriptionHtml) || title, DESCRIPTION_MAX)],
    ['g:link', item.hasVariants ? `${link}?variant=${encodeURIComponent(item.id)}` : link],
    ['g:image_link', image],
    ...others.slice(0, IMAGES_MAX).map((url) => ['g:additional_image_link', url] as const),
    ['g:availability', item.available ? inStock : outOfStock],
    ['g:price', amount(item.formerAmount ?? item.priceAmount)],
    ['g:sale_price', item.formerAmount === null ? null : amount(item.priceAmount)],
    ['g:condition', 'new'],
    ['g:brand', item.vendor],
    ['g:gtin', gtin],
    ['g:mpn', item.sku],
    ['g:identifier_exists', isIdentified ? null : 'no'],
    ['g:product_type', item.productType],
    ['g:shipping_weight', item.weightGrams === null ? null : `${String(item.weightGrams)} g`],
  ];
  const elements = fields.flatMap(([name, value]) =>
    value === null || value === '' ? [] : [`<${name}>${xmlText(value)}</${name}>`],
  );
  return `<item>${elements.join('')}</item>\n`;
}

export function feedStart({ name, origin }: FeedShop): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel>' +
    `<title>${xmlText(name)}</title><link>${xmlText(origin)}</link>` +
    `<description>${xmlText(name)}</description>\n`
  );
}

export const FEED_END = '</channel>\n</rss>\n';
