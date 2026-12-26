// What a shopper's cart looks like to a theme (storefront §9; P4.2.4): the store's own host answers
// it at `CART_PATHS`, ready to show, with prices formatted and every sentence written in the
// store's language. So the browser holds no credential, formats no money and computes no amount: it
// only shows a quantity before the store has confirmed it. A module without React, so that the
// storefront's routes can import what they answer.
import { PREVIEW_PARAMETER } from '../preview.ts';

/** The cart's page, and the endpoints of the store's host that answer a `CartAnswer`. */
export const CART_PAGE = '/cart';
export const CART_PATHS = Object.freeze({
  /** GET: the cart. */
  read: '/cart/data',
  /** POST `CartAddition`; the product form without JavaScript posts here too. */
  add: '/cart/add',
  /** POST `{ lineId, quantity }`; a quantity of 0 removes the line. */
  change: '/cart/change',
  /** POST `{ note }`. */
  note: '/cart/note',
  /** POST `{ code, applied }`: applies a discount code, or removes it. */
  discount: '/cart/discount',
});

interface ShownCartImage {
  readonly url: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
}

export interface ShownCartLine {
  readonly id: string;
  readonly title: string;
  /** The variant's title; `null` for a product without options. */
  readonly variant: string | null;
  /** The product's page with this variant; `null` once it is no longer sold. */
  readonly href: string | null;
  readonly image: ShownCartImage | null;
  readonly properties: readonly { readonly name: string; readonly value: string }[];
  readonly quantity: number;
  /** The most units the line can have now; `0` when it can no longer be bought. */
  readonly maxQuantity: number;
  readonly unitPrice: string;
  /** The price it replaces, when the line is on sale. */
  readonly compareAtPrice: string | null;
  readonly total: string;
  /** Why the line cannot be bought as it is; `null` when it can. */
  readonly problem: string | null;
}

export interface CartNoticeText {
  readonly lineId: string;
  readonly text: string;
}

/** A discount code of the cart (DSC-001; P4.5.4). */
export interface ShownCartDiscountCode {
  /** As the merchant writes it. */
  readonly code: string;
  /** The merchant's name for it; `null` without one. */
  readonly title: string | null;
  /** What it does, as "$5.00 off"; `null` while it takes nothing off. */
  readonly effect: string | null;
  /** Why it does not apply to the cart as it is; `null` when it does. */
  readonly problem: string | null;
}

/** A discount that applies without a code (DSC-003). */
export interface ShownAutomaticDiscount {
  readonly title: string;
  /** What it does, as "$5.00 off". */
  readonly effect: string;
}

export interface ShownCart {
  readonly lines: readonly ShownCartLine[];
  readonly itemCount: number;
  readonly subtotal: string;
  /** `null` without a discount. */
  readonly discount: string | null;
  /** The codes the shopper entered, applying or not; a cart takes one at a time. */
  readonly discountCodes: readonly ShownCartDiscountCode[];
  readonly automaticDiscounts: readonly ShownAutomaticDiscount[];
  readonly total: string;
  /** Whether the prices include their tax (TAX-001): the cart then does not promise to add it. */
  readonly taxesIncluded: boolean;
  /** Put together by the store for this shopper (ORD-008): what is in it cannot change. */
  readonly isPrepared: boolean;
  readonly note: string;
  /** Whether every line can be bought as it is. */
  readonly checkoutReady: boolean;
  /** What a screen reader says of the cart's size, as "3 items". */
  readonly announcement: string;
  /** What changed since the shopper last saw the cart (CRT-003); the store says each once. */
  readonly notices: readonly CartNoticeText[];
}

export interface CartAnswer {
  /** The cart as it is now; `null` when the store could not tell. */
  readonly cart: ShownCart | null;
  /** Why a change was refused, for the shopper; `null` when it was made. */
  readonly message: string | null;
}

export interface CartAddition {
  readonly variantId: string;
  readonly quantity: number;
  readonly properties?: readonly { readonly name: string; readonly value: string }[];
}

type Shape = Readonly<Record<string, (value: unknown) => boolean>>;

const isText = (value: unknown): value is string => typeof value === 'string';
const isTextOrNull = (value: unknown) => value === null || isText(value);
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const isFlag = (value: unknown) => typeof value === 'boolean';
const listOf = (item: (value: unknown) => boolean) => (value: unknown) =>
  Array.isArray(value) && value.every(item);
const shaped = (shape: Shape) => (value: unknown) =>
  typeof value === 'object' &&
  value !== null &&
  Object.entries(shape).every(([name, check]) => check(Reflect.get(value, name)));

/** A path of the store: `/…`, never `//…` or `/\…`, which browsers read as another host. */
const isStorePath = (value: unknown) => isText(value) && /^\/(?![/\\])/u.test(value);

const isImage = shaped({ url: isText, alt: isText, width: isCount, height: isCount });

const isLine = shaped({
  id: isText,
  title: isText,
  variant: isTextOrNull,
  href: (value) => value === null || isStorePath(value),
  image: (value) => value === null || isImage(value),
  properties: listOf(shaped({ name: isText, value: isText })),
  quantity: isCount,
  maxQuantity: isCount,
  unitPrice: isText,
  compareAtPrice: isTextOrNull,
  total: isText,
  problem: isTextOrNull,
});

const isCart = shaped({
  lines: listOf(isLine),
  itemCount: isCount,
  subtotal: isText,
  discount: isTextOrNull,
  discountCodes: listOf(
    shaped({ code: isText, title: isTextOrNull, effect: isTextOrNull, problem: isTextOrNull }),
  ),
  automaticDiscounts: listOf(shaped({ title: isText, effect: isText })),
  total: isText,
  note: isText,
  checkoutReady: isFlag,
  announcement: isText,
  notices: listOf(shaped({ lineId: isText, text: isText })),
});

const isAnswer = shaped({
  cart: (value) => value === null || isCart(value),
  message: isTextOrNull,
});

/** An answer of the cart's endpoints, or `null` when it is not one. */
export function parseCartAnswer(value: unknown): CartAnswer | null {
  // Verified boundary: `isAnswer` checked every field the type has.
  return isAnswer(value) ? (value as CartAnswer) : null;
}

/** `path` from a page whose query is `pageSearch`: a page in preview passes its token on. */
export function cartUrl(path: string, pageSearch = ''): string {
  const preview = new URLSearchParams(pageSearch).get(PREVIEW_PARAMETER);
  return preview === null || preview === ''
    ? path
    : `${path}?${new URLSearchParams({ [PREVIEW_PARAMETER]: preview }).toString()}`;
}
