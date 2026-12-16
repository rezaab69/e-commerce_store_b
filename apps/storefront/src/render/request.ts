// What one store request renders with, shared by its layout, its page and its not-found page:
// the API client with the request's credentials, the data client loaders receive, and the store
// and theme. React's `cache` keeps one of each per request: server components cannot share React
// context, and the SDK's primitives read the render context registered here. Nothing here reads
// a cookie or a header: the store and the preview token come from the path the proxy rewrote.
import { parseKeyRing } from '@sb/contracts/signed-token';
import { type CurrencyCode, isCurrencyCode, systemClock } from '@sb/core';
import { createFormatters, textDirection } from '@sb/i18n';
import type { StorefrontClient, ThemeDefinition } from '@sb/theme-sdk';
import {
  configureRenderContext,
  createStorefrontClient,
  type RenderContext,
} from '@sb/theme-sdk/runtime';
import { cache } from 'react';

import { HttpCache } from '../data/http-cache.ts';
import { createStoreApi, type StoreApi } from '../data/store-api.ts';
import { env } from '../env.ts';
import { translatorFor, type Translator } from '../i18n.ts';
import { loadLayout, loadStore, type StoreSnapshot } from './page-data.ts';
import { suggestRequestOf, suggestResponse } from './suggest.ts';
import { logEvent } from '../log.ts';
import { themeText } from './theme-text.ts';

const keys = parseKeyRing(env.STOREFRONT_SERVICE_KEYS);

/** One per process: the storefront's cache of API answers (`data/http-cache.ts`). */
const answers = new HttpCache({ now: () => performance.now() });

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
    storefront: createStorefrontClient(api),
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

/** Sets the request's render context as given (the playground's). */
export function assignRenderContext(value: RenderContext): void {
  renderContext().value = value;
}

configureRenderContext(() => {
  const { value } = renderContext();
  if (value === null) throw new Error('A store page rendered before its render context was set');
  return value;
});
