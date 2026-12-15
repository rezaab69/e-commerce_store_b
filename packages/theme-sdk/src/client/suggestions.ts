// What predictive search shows (SFR-005; P3.7.3): the storefront answers it on the store's own
// host, at `SUGGEST_PATH`, ready to show: links, formatted prices, an image of a size for a
// thumbnail and a sentence for screen readers. So the browser formats nothing and needs no
// credential, and no visitor-specific data is involved (storefront §9). A module without React,
// so that the storefront's route can import what it answers.
import { PREVIEW_PARAMETER } from '../preview.ts';

/** Where the store's host answers suggestions: `?q=` the words, and `limit` of each kind. */
export const SUGGEST_PATH = '/search/suggest';

/** The most suggestions of each kind a theme may ask for. */
export const SUGGESTIONS_LIMIT_MAX = 10;

export interface SuggestedProduct {
  readonly title: string;
  readonly href: string;
  /** Formatted in the store's locale, "From" included when the variants' prices differ. */
  readonly price: string;
  readonly image: {
    readonly url: string;
    readonly alt: string;
    readonly width: number;
    readonly height: number;
  } | null;
}

export interface SuggestedCollection {
  readonly title: string;
  readonly href: string;
}

export interface Suggestions {
  /** The words these suggestions are for. */
  readonly query: string;
  readonly products: readonly SuggestedProduct[];
  readonly collections: readonly SuggestedCollection[];
  /** What a screen reader announces once they arrive, as "3 products and 1 collection". */
  readonly announcement: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === 'string';

function isImage(value: unknown): value is SuggestedProduct['image'] {
  return (
    value === null ||
    (isRecord(value) &&
      isText(value.url) &&
      isText(value.alt) &&
      typeof value.width === 'number' &&
      typeof value.height === 'number')
  );
}

/** A path of the store: `/…`, never `//…` or `/\\…`, which browsers read as another host. */
const STORE_PATH = /^\/(?![/\\])/u;

function isLink(value: unknown): value is SuggestedCollection {
  return (
    isRecord(value) && isText(value.title) && isText(value.href) && STORE_PATH.test(value.href)
  );
}

function isProduct(value: unknown): value is SuggestedProduct {
  return isLink(value) && isRecord(value) && isText(value.price) && isImage(value.image);
}

/**
 * Suggestions as the storefront answered them, or `null` when the answer is not what it answers:
 * the browser reads it, so it is checked, and every link stays on the store.
 */
export function parseSuggestions(value: unknown): Suggestions | null {
  if (
    !isRecord(value) ||
    !isText(value.query) ||
    !isText(value.announcement) ||
    !Array.isArray(value.products) ||
    !Array.isArray(value.collections) ||
    !value.products.every(isProduct) ||
    !value.collections.every(isLink)
  ) {
    return null;
  }
  return {
    query: value.query,
    products: value.products,
    collections: value.collections,
    announcement: value.announcement,
  };
}

/**
 * The address to ask for suggestions from a page whose query is `pageSearch`: a page in preview
 * passes its preview token on, as links do (storefront §11).
 */
export function suggestUrl(query: string, limit: number, pageSearch = ''): string {
  const asked = new URLSearchParams({ q: query, limit: String(limit) });
  const preview = new URLSearchParams(pageSearch).get(PREVIEW_PARAMETER);
  if (preview !== null && preview !== '') asked.set(PREVIEW_PARAMETER, preview);
  return `${SUGGEST_PATH}?${asked.toString()}`;
}
