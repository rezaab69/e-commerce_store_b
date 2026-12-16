// A store's pages (storefront §6; P3.4.2 to P3.4.4): the document with the store's language,
// direction and theme settings, then the header group, the route's template and the footer group.
// The live and draft route trees (`src/app/live`, `src/app/draft`) render these with the store
// and, in draft mode, the preview token from their path; nothing reads a cookie or a header.
import type { ThemeDefinition } from '@sb/theme-sdk';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { JSX, ReactNode } from 'react';

import { catalogLocale, translatorFor } from '../i18n.ts';
import { logEvent } from '../log.ts';
import { cssVariables } from './css-variables.ts';
import { listingIndexing } from './indexing.ts';
import { loadPage, NOT_FOUND_ROUTE, type PageRequest, type StoreSnapshot } from './page-data.ts';
import {
  rememberedPlace,
  rememberPlace,
  setRenderContext,
  storeLanguage,
  storeLayout,
  storeRequest,
  storeSnapshot,
} from './request.ts';
import { matchRoute } from './routes.ts';
import { TemplateSections } from './sections.tsx';

export interface StoreParams {
  readonly storeId: string;
  readonly previewToken: string | null;
}

/**
 * What Next.js passes the route trees' layouts and pages. They are written out rather than taken
 * from the `LayoutProps` and `PageProps` that `next typegen` generates, so that linting does not
 * depend on generated files; the type check still compares them with Next.js's own.
 */
export interface RouteLayoutProps<Params> {
  readonly params: Promise<Params>;
  readonly children: ReactNode;
}

export interface RoutePageProps<Params> {
  readonly params: Promise<Params>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}

/** The route trees' parameters are URL-encoded segments; Next.js decodes them. */
export function storeParams(store: string, token?: string): StoreParams {
  return { storeId: store, previewToken: token ?? null };
}

/** `<title>` and robots; per-page metadata comes with P3-WP8. */
export async function storeMetadata({ storeId, previewToken }: StoreParams): Promise<Metadata> {
  const load = await storeSnapshot(storeId, previewToken);
  const draft = previewToken !== null;
  return {
    ...(load.kind === 'ready' ? { title: load.snapshot.store.name } : {}),
    ...(draft ? { robots: { index: false, follow: false } } : {}),
  };
}

/**
 * A live page's own metadata: for now what search engines are told of listing views (P3.7.4,
 * `indexing.ts`). Draft pages keep their layout's `noindex, nofollow`.
 */
export async function livePageMetadata({
  storeId,
  segments,
  searchParams,
}: {
  readonly storeId: string;
  readonly segments: readonly string[] | undefined;
  readonly searchParams: Readonly<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const load = await storeSnapshot(storeId, null);
  if (load.kind !== 'ready') return {};
  const place = placeOf(segments);
  return listingIndexing(matchRoute(place.segments), {
    path: place.path,
    query: queryOf(searchParams),
    domain: load.snapshot.store.primaryDomain,
  });
}

/** The root layout of a store's pages: `<html>` with the store's language and theme settings. */
export async function StoreDocument({
  storeId,
  previewToken,
  children,
}: StoreParams & { readonly children: ReactNode }): Promise<JSX.Element> {
  const load = await storeSnapshot(storeId, previewToken);
  if (load.kind === 'preview-refused') return <PreviewRefused />;
  const { snapshot } = load;
  const { locale, direction } = storeLanguage(snapshot);
  const { settings } = await storeLayout(storeId, previewToken, snapshot);
  return (
    <html
      lang={locale}
      dir={direction}
      style={cssVariables(snapshot.definition.manifest.settings, settings)}
    >
      <body>
        <ThemeStyles theme={snapshot.definition} />
        {children}
      </body>
    </html>
  );
}

/**
 * The theme's stylesheet, which React puts in the document's head. It is rendered by the layout,
 * outside every section's Suspense boundary, so it arrives with the first bytes and applies without
 * JavaScript; React sends it once per page, keyed by the theme's version.
 */
export function ThemeStyles({ theme }: { readonly theme: ThemeDefinition }): JSX.Element | null {
  if (theme.styles === '') return null;
  return (
    <style href={`sb-theme-${theme.name}-${theme.version}`} precedence="sb-theme">
      {theme.styles}
    </style>
  );
}

/** Where a draft is asked for with a token that is invalid or expired (storefront §11). */
function PreviewRefused(): JSX.Element {
  const t = translatorFor(null);
  const lang = catalogLocale(null);
  return (
    <html lang={lang} dir="ltr">
      <body>
        <main style={{ maxInlineSize: '36rem', marginInline: 'auto', padding: '1.5rem' }}>
          <h1>{t('storefront.previewInvalid.title')}</h1>
          <p>{t('storefront.previewInvalid.description')}</p>
        </main>
      </body>
    </html>
  );
}

function invalidTemplate(storeId: string) {
  return (key: string) => {
    logEvent('error', 'template.invalid', { storeId, key });
  };
}

/** The path's segments, which Next.js decodes, and the path as a shopper sees it. */
function placeOf(segments: readonly string[] | undefined): { segments: string[]; path: string } {
  const decoded = [...(segments ?? [])];
  return { segments: decoded, path: `/${decoded.map(encodeURIComponent).join('/')}` };
}

/** A query as loaders receive it: every value of each parameter. */
function queryOf(
  searchParams: Readonly<Record<string, string | string[] | undefined>>,
): Readonly<Record<string, readonly string[]>> {
  const query: Record<string, readonly string[]> = {};
  for (const [name, value] of Object.entries(searchParams)) {
    if (value !== undefined) query[name] = Array.isArray(value) ? value : [value];
  }
  return query;
}

/** A page of the store: the template of its route between the section groups. */
export async function StorePage({
  storeId,
  previewToken,
  segments,
  searchParams,
}: StoreParams & {
  readonly segments: readonly string[] | undefined;
  readonly searchParams: Readonly<Record<string, string | string[] | undefined>>;
}): Promise<JSX.Element | null> {
  const load = await storeSnapshot(storeId, previewToken);
  if (load.kind === 'preview-refused') return null;
  const place = placeOf(segments);
  rememberPlace({ storeId, previewToken, path: place.path });
  const request: PageRequest = {
    match: matchRoute(place.segments),
    path: place.path,
    query: queryOf(searchParams),
  };
  const page = await renderPage(load.snapshot, { storeId, previewToken }, request);
  if (page === null) notFound();
  return page;
}

/** The theme's 404 template, for the page that was not found. */
export async function StoreNotFound(): Promise<JSX.Element | null> {
  const place = rememberedPlace();
  if (place === null) return null;
  const load = await storeSnapshot(place.storeId, place.previewToken);
  if (load.kind === 'preview-refused') return null;
  return renderPage(load.snapshot, place, {
    match: NOT_FOUND_ROUTE,
    path: place.path,
    query: {},
  });
}

async function renderPage(
  snapshot: StoreSnapshot,
  { storeId, previewToken }: StoreParams,
  request: PageRequest,
): Promise<JSX.Element | null> {
  setRenderContext(snapshot, previewToken);
  const { api, storefront, draft } = storeRequest(storeId, previewToken);
  const [page, layout] = await Promise.all([
    loadPage(api, storefront, snapshot, request, invalidTemplate(storeId)),
    storeLayout(storeId, previewToken, snapshot),
  ]);
  if (page.kind === 'not-found') return null;
  const { t } = storeLanguage(snapshot);
  const options = {
    theme: snapshot.definition,
    storefront,
    route: page.route,
    draft,
    failedMessage: (type: string) => t('storefront.section.failed', { type }),
    storeId,
  };
  return (
    <>
      {layout.header === null ? null : (
        <TemplateSections template={layout.header} options={options} />
      )}
      <main id="main-content">
        <TemplateSections template={page.template} options={options} />
      </main>
      {layout.footer === null ? null : (
        <TemplateSections template={layout.footer} options={options} />
      )}
    </>
  );
}
