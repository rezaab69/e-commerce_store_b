// Predictive search on the store's own host (P3.7.3; storefront §9): `/search/suggest?q=` asks the
// Storefront API for suggestions and answers them ready to show, so the shopper's browser formats
// nothing and holds no credential. It reads only the request's address, never a cookie or a
// header, as every public route (P3.4.7); in draft mode the preview token is in the route.
import { ApiError } from '@sb/api-client';
import { SEARCH_MAX_LENGTH } from '@sb/contracts';
import type { Formatters } from '@sb/i18n';
import { type Money, parseMoney } from '@sb/core';
import {
  PREVIEW_PARAMETER,
  type SuggestedProduct,
  type Suggestions,
  SUGGESTIONS_LIMIT_MAX,
} from '@sb/theme-sdk/runtime';

import type { Translator } from '../i18n.ts';
import type { StoreApi } from '../data/store-api.ts';

/** Suggestions of each kind when the address does not say. */
const DEFAULT_LIMIT = 4;

/** The width a suggestion's picture is shown at, at most; its smallest size this wide is used. */
const THUMBNAIL_WIDTH = 128;

export interface SuggestRequest {
  /** The words, spaces collapsed; empty when there are none to ask about. */
  readonly words: string;
  readonly limit: number;
}

/** The words and the limit of `/search/suggest?q=…&limit=…`; what is out of range is clamped. */
export function suggestRequestOf(searchParams: URLSearchParams): SuggestRequest {
  const words = (searchParams.get('q') ?? '').trim().replaceAll(/\s+/gu, ' ');
  const asked = Number.parseInt(searchParams.get('limit') ?? '', 10);
  const limit = Number.isNaN(asked) ? DEFAULT_LIMIT : asked;
  return {
    words: words.slice(0, SEARCH_MAX_LENGTH).trim(),
    limit: Math.min(Math.max(limit, 1), SUGGESTIONS_LIMIT_MAX),
  };
}

/** What the Storefront API suggests (`suggestStorefrontSearch`). */
type Answered = Awaited<ReturnType<StoreApi['suggestStorefrontSearch']>>;
type AnsweredImage = Answered['products'][number]['featuredImage'];

/** A small picture of `image`: its smallest size that is wide enough. */
export function thumbnailOf(image: AnsweredImage): SuggestedProduct['image'] {
  if (image === null) return null;
  const fitting = [...image.sizes]
    .sort((a, b) => a.width - b.width)
    .find(({ width }) => width >= THUMBNAIL_WIDTH);
  const width = fitting?.width ?? image.width;
  return {
    url: fitting?.url ?? image.url,
    alt: image.alt,
    width,
    height: Math.max(1, Math.round((image.height * width) / image.width)),
  };
}

/** A price as the API answers it: the API answers only currencies the platform knows. */
export function moneyOf({ amount, currency }: Answered['products'][number]['price']): Money {
  const parsed = parseMoney(amount, currency);
  if (!parsed.ok) throw new Error(`The API answered a price the platform cannot show: ${currency}`);
  return parsed.value;
}

export interface SuggestionText {
  readonly formatters: Formatters;
  readonly t: Translator;
  /** In draft mode, the token links carry so the shopper stays on the draft. */
  readonly previewToken: string | null;
}

/** `path` of the store, without a query, with the preview token that keeps a shopper on the draft. */
export function previewPath(path: string, previewToken: string | null): string {
  return previewToken === null
    ? path
    : `${path}?${new URLSearchParams({ [PREVIEW_PARAMETER]: previewToken }).toString()}`;
}

/** What the store's host answers: the API's suggestions, ready to show. */
export function suggestionsOf(
  words: string,
  answered: Answered,
  { formatters, t, previewToken }: SuggestionText,
): Suggestions {
  const href = (path: string) => previewPath(path, previewToken);
  const products = answered.products.map((product) => {
    const price = formatters.money(moneyOf(product.price));
    return {
      title: product.title,
      href: href(`/products/${encodeURIComponent(product.handle)}`),
      price: product.priceVaries ? t('storefront.price.from', { price }) : price,
      image: thumbnailOf(product.featuredImage),
    };
  });
  const collections = answered.collections.map(({ title, handle }) => ({
    title,
    href: href(`/collections/${encodeURIComponent(handle)}`),
  }));
  return {
    query: words,
    products,
    collections,
    announcement: t('storefront.search.suggestions', {
      products: products.length,
      collections: collections.length,
    }),
  };
}

const NOTHING: Answered = { products: [], collections: [] };

/**
 * The answer to `/search/suggest` for a store: 200 with suggestions, 503 while search is
 * unavailable. Answers to the live store may be kept for half a minute, as the API's are; a
 * draft's are not kept.
 */
export async function suggestResponse(
  api: StoreApi,
  request: SuggestRequest,
  text: SuggestionText,
): Promise<Response> {
  const cacheControl = text.previewToken === null ? 'private, max-age=30' : 'no-store';
  let answered = NOTHING;
  if (request.words !== '') {
    try {
      answered = await api.suggestStorefrontSearch({
        query: { q: request.words, limit: request.limit },
      });
    } catch (error) {
      // No answer at all, or a fault of the API's: search is unavailable for a moment.
      if (!(error instanceof ApiError) || (error.status !== null && error.status < 500)) {
        throw error;
      }
      return Response.json(
        { status: 'unavailable' },
        { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '5' } },
      );
    }
  }
  return Response.json(suggestionsOf(request.words, answered, text), {
    headers: { 'cache-control': cacheControl },
  });
}
