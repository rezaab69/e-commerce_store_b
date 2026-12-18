// What one store request renders with, shared by its layout, its page and its not-found page:
// the API client with the request's credentials, the data client loaders receive, and the store
// and theme. React's `cache` keeps one of each per request: server components cannot share React
// context, and the SDK's primitives read the render context registered here. Nothing here reads
// a cookie or a header: the store and the preview token come from the path the proxy rewrote.
import { parseKeyRing } from '@sb/contracts/signed-token';
import { createUuidV7Generator, type CurrencyCode, isCurrencyCode, systemClock } from '@sb/core';
import { createFormatters, textDirection } from '@sb/i18n';
import type { StorefrontClient, ThemeDefinition } from '@sb/theme-sdk';
import {
  configureRenderContext,
  createStorefrontClient,
  type RenderContext,
} from '@sb/theme-sdk/runtime';
import { metrics } from '@opentelemetry/api';
import { cache } from 'react';

import { HttpCache } from '../data/http-cache.ts';
import { SharedHttpCache } from '../data/shared-cache.ts';
import { createValkeyClient, ValkeyCacheBackend } from '../data/valkey-backend.ts';
import { createStoreApi, type StoreApi } from '../data/store-api.ts';
import { env, storeOrigin } from '../env.ts';
import { translatorFor, type Translator } from '../i18n.ts';
import { loadLayout, loadStore, type StoreSnapshot } from './page-data.ts';
import { sharingReads } from './shared-reads.ts';
import {
  resourcePath,
  robotsTxt,
  SITEMAP_PAGES,
  type SitemapFile,
  sitemapIndex,
  urlSet,
} from './sitemaps.ts';
import { suggestRequestOf, suggestResponse } from './suggest.ts';
import { logEvent } from '../log.ts';
import { themeText } from './theme-text.ts';

const keys = parseKeyRing(env.STOREFRONT_SERVICE_KEYS);

/** Logs a failure at most once a minute, with the first error of that minute. */
function oncePerMinute(event: string): (error: unknown) => void {
  let last = Number.NEGATIVE_INFINITY;
  return (error) => {
    const now = performance.now();
    if (now - last < 60_000) return;
    last = now;
    logEvent('warn', event, {}, error);
  };
}

const lookups = metrics.getMeter('@sb/storefront').createCounter('sb.storefront.cache.lookups', {
  description:
    'Lookups in the shared cache of Storefront API answers, by store and result; the hit ratio is hit / all (P3.9.5)',
});

/**
 * One per process: the shared cache of API answers in Valkey (`data/shared-cache.ts`), falling back
 * to the process's own (`data/http-cache.ts`) while Valkey is unreachable.
 */
const answers = new SharedHttpCache({
  backend: new ValkeyCacheBackend(
    createValkeyClient(env.VALKEY_URL, { onError: oncePerMinute('cache.valkey_unavailable') }),
  ),
  fallback: new HttpCache({ now: () => performance.now() }),
  onResult: (result, storeId) => {
    lookups.add(1, { 'sb.store_id': storeId ?? 'none', 'sb.cache.result': result });
  },
  onBackendFailure: oncePerMinute('cache.shared_cache_failed'),
  ids: createUuidV7Generator(),
});

export interface StoreRequest {
  readonly api: StoreApi;
  readonly storefront: StorefrontClient;
  readonly draft: boolean;
  readonly previewToken: string | null;
}

/** The clients of a store request; `previewToken` in draft mode. */
export const storeRequest = cache((storeId: string, previewToken: string | null): StoreRequest => {
  const api = createStoreApi({
    baseUrl: env.API_URL,
    keys,
    claims: { storeId },
    previewToken,
    cache: answers,
    clock: systemClock,
  });
  return {
    api,
    storefront: sharingReads(createStorefrontClient(api)),
    draft: previewToken !== null,
    previewToken,
  };
});

/** The store and its theme, read once per request. */
export const storeSnapshot = cache((storeId: string, previewToken: string | null) => {
  const { api, draft } = storeRequest(storeId, previewToken);
  return loadStore(api, { draft });
});

/** The theme's global settings and section groups, resolved once per request. */
export const storeLayout = cache(
  (storeId: string, previewToken: string | null, snapshot: StoreSnapshot) => {
    const { api, storefront } = storeRequest(storeId, previewToken);
    return loadLayout(api, storefront, snapshot, (key) => {
      logEvent('error', 'template.invalid', { storeId, key });
    });
  },
);

/** Where a store request is, for its not-found page, which receives no parameters. */
export interface RequestPlace {
  readonly storeId: string;
  readonly previewToken: string | null;
  readonly path: string;
}

const place = cache((): { value: RequestPlace | null } => ({ value: null }));

/** Called by a page before it answers not found. */
export function rememberPlace(value: RequestPlace): void {
  place().value = value;
}

export function rememberedPlace(): RequestPlace | null {
  return place().value;
}

/** The language of the store's text, and the runtime's own text in it. */
export function storeLanguage(snapshot: StoreSnapshot): {
  readonly locale: string;
  readonly direction: 'ltr' | 'rtl';
  readonly t: Translator;
} {
  const locale = snapshot.store.defaultLocale;
  return { locale, direction: textDirection(locale), t: translatorFor(locale) };
}

const renderContext = cache((): { value: RenderContext | null } => ({ value: null }));

/** What the primitives read when `theme` renders for a store of this name, language and zone. */
export function renderContextFor(
  theme: ThemeDefinition,
  {
    storeName,
    locale,
    timeZone,
    currency,
    previewToken,
  }: {
    readonly storeName: string;
    readonly locale: string;
    readonly timeZone: string;
    readonly currency: CurrencyCode;
    readonly previewToken: string | null;
  },
): RenderContext {
  const t = translatorFor(locale);
  return {
    locale,
    currency,
    direction: textDirection(locale),
    formatters: createFormatters({ locale, timeZone }),
    mode: previewToken === null ? 'live' : 'draft',
    previewToken,
    labels: {
      regularPrice: t('storefront.price.regular'),
      salePrice: t('storefront.price.sale'),
      priceFrom: (price) => t('storefront.price.from', { price }),
    },
    text: themeText(theme, { locale, timeZone }),
    store: { name: storeName },
  };
}

/**
 * The store's currency. The API answers a currency the platform knows, as it checks every store's
 * at provisioning; an unknown one is a fault of the platform, not of the request.
 */
function storeCurrency(code: string): CurrencyCode {
  if (!isCurrencyCode(code))
    throw new Error(`The store's currency ${code} is not one the platform knows`);
  return code;
}

/** Sets what the primitives read for this request (`@sb/theme-sdk` primitives). */
export function setRenderContext(snapshot: StoreSnapshot, previewToken: string | null): void {
  assignRenderContext(
    renderContextFor(snapshot.definition, {
      storeName: snapshot.store.name,
      locale: snapshot.store.defaultLocale,
      timeZone: snapshot.store.timezone,
      currency: storeCurrency(snapshot.store.currencyCode),
      previewToken,
    }),
  );
}

/**
 * The answer to `/search/suggest` on a store's host (`render/suggest.ts`): 404 for a preview that
 * was refused, as its pages are.
 */
export async function storeSuggestions(
  storeId: string,
  previewToken: string | null,
  searchParams: URLSearchParams,
): Promise<Response> {
  const load = await storeSnapshot(storeId, previewToken);
  if (load.kind === 'preview-refused') {
    return Response.json({ status: 'not_found' }, { status: 404, headers: NO_STORE });
  }
  const { store } = load.snapshot;
  const { api } = storeRequest(storeId, previewToken);
  return suggestResponse(api, suggestRequestOf(searchParams), {
    formatters: createFormatters({ locale: store.defaultLocale, timeZone: store.timezone }),
    t: translatorFor(store.defaultLocale),
    previewToken,
  });
}

const NO_STORE = { 'cache-control': 'no-store' };

/** What a store tells crawlers (`render/sitemaps.ts`): `robots.txt`, the sitemap index, a map. */
export type CrawlerFile = { readonly kind: 'robots' } | { readonly kind: 'index' } | SitemapFile;

const TEXT = { 'content-type': 'text/plain; charset=utf-8' };
const XML = { 'content-type': 'application/xml; charset=utf-8' };

/**
 * The answer to `robots.txt` or a sitemap on a store's live host: 404 for a map past the last, and
 * 503 while the API cannot answer, which crawlers take as "come back later".
 */
export async function crawlerResponse(storeId: string, file: CrawlerFile): Promise<Response> {
  const { api } = storeRequest(storeId, null);
  try {
    const origin = storeOrigin((await api.getStorefrontStore()).primaryDomain);
    switch (file.kind) {
      case 'robots':
        return new Response(robotsTxt(origin), { headers: TEXT });
      case 'index':
        return new Response(sitemapIndex(origin, await api.getStorefrontSitemap()), {
          headers: XML,
        });
      case 'pages':
        return new Response(urlSet(origin, SITEMAP_PAGES), { headers: XML });
      case 'resource': {
        const { resource, page } = file;
        const { data } = await api.listStorefrontSitemapEntries({
          params: { resource },
          query: { page },
        });
        if (data.length === 0 && page > 1) {
          return new Response('Not found', { status: 404, headers: TEXT });
        }
        const urls = data.map(({ handle, updatedAt }) => ({
          path: resourcePath(resource, handle),
          updatedAt,
        }));
        return new Response(urlSet(origin, urls), { headers: XML });
      }
    }
  } catch (error) {
    logEvent('error', 'crawler_file.failed', { storeId, file: file.kind }, error);
    return new Response('Unavailable', {
      status: 503,
      headers: { ...TEXT, ...NO_STORE, 'retry-after': '60' },
    });
  }
}

/** Sets the request's render context as given (the playground's). */
export function assignRenderContext(value: RenderContext): void {
  renderContext().value = value;
}

configureRenderContext(() => {
  const { value } = renderContext();
  if (value === null) throw new Error('A store page rendered before its render context was set');
  return value;
});
