// A store's pages (storefront §6; P3.4.2 to P3.4.4): the document with the store's language,
// direction and theme settings, then the header group, the route's template and the footer group.
// The live and draft route trees (`src/app/live`, `src/app/draft`) render these with the store
// and, in draft mode, the preview token from their path; nothing reads a cookie or a header.
import type { FontId, FontScript } from '@sb/contracts';
import { decimalAmount, isCurrencyCode, money } from '@sb/core';
import { supportedLocale } from '@sb/i18n';
import type { StorefrontClient, StorefrontProduct, ThemeDefinition } from '@sb/theme-sdk';
import {
  EDITOR_ATTRIBUTES,
  matchRoute,
  type RouteMatch,
  TEMPLATE_PARAMETER,
} from '@sb/theme-sdk/runtime';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { JSX, ReactNode } from 'react';

import { env, storeOrigin } from '../env.ts';
import { fontFaceCss, fontPreloads, fontsInUse, scriptOf } from '../fonts/faces.ts';
import { translatorFor } from '../i18n.ts';
import { logEvent } from '../log.ts';
import { appFrames, pageOf } from './app-extensions.ts';
import { cssVariables, fontSettings } from './css-variables.ts';
import { CustomStyles } from './custom-styles.tsx';
import { pageStyles, StyleDefinitions } from './element-styles.tsx';
import { Entrances } from './entrances.tsx';
import { brandImages, pageMetadata, type PageSubject } from './metadata.ts';
import { loadPage, NOT_FOUND_ROUTE, type PageRequest, type StoreSnapshot } from './page-data.ts';
import { placeOf } from './place.ts';
import {
  rememberedPlace,
  type RequestPlace,
  rememberPlace,
  setRenderContext,
  storeLanguage,
  storeLayout,
  storeRequest,
  storeSnapshot,
} from './request.ts';
import { PlatformBadge } from './platform-badge.tsx';
import { policyTypeOf } from './resources.ts';
import { askEarlyScript } from '../tracking/ask-early.ts';
import type { AppPage, Tracking } from '../tracking/consent.ts';
import { consentTexts, viewedProduct } from '../tracking/page-props.ts';
import { Visits } from '../tracking/visits.tsx';
import { TemplateSections } from './sections.tsx';
import { scriptJson, structuredData } from './structured-data.ts';
import { WebVitalsReporter } from './web-vitals-reporter.tsx';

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

/** The parameters of the route trees: ids and tokens, which are the same encoded and decoded. */
export function storeParams(store: string, token?: string): StoreParams {
  return { storeId: store, previewToken: token ?? null };
}

/** The store's name as the title of its pages without one; drafts are never indexed. */
export async function storeMetadata({ storeId, previewToken }: StoreParams): Promise<Metadata> {
  const load = await storeSnapshot(storeId, previewToken);
  const draft = previewToken !== null;
  return {
    ...(load.kind === 'ready' ? { title: load.snapshot.store.name } : {}),
    ...(draft ? { robots: DRAFT_ROBOTS } : {}),
  };
}

const DRAFT_ROBOTS: Metadata['robots'] = { index: false, follow: false };

/** What the page at `match` shows: the product or collection it names, looked up once. */
/** The kind of page and what it is about, as apps are told (ADR-030). */
function pageOfSubject(match: RouteMatch, subject: PageSubject): AppPage {
  const id =
    'product' in subject
      ? subject.product.id
      : 'collection' in subject
        ? subject.collection.id
        : null;
  return pageOf(match.kind === 'template' ? match.templateKey : '404', id);
}

async function subjectOf(storefront: StorefrontClient, match: RouteMatch): Promise<PageSubject> {
  if (match.kind === 'not-found') return { kind: 'not-found' };
  const named = match.resource;
  if (named === null) return { kind: 'route' };
  switch (named.type) {
    case 'product': {
      const product = await storefront.products.get({ handle: named.handle });
      return product === null ? { kind: 'not-found' } : { kind: 'product', product };
    }
    case 'collection': {
      const collection = await storefront.collections.get({ handle: named.handle });
      return collection === null ? { kind: 'not-found' } : { kind: 'collection', collection };
    }
    case 'page': {
      const page = await storefront.pages.get({ handle: named.handle });
      return page === null ? { kind: 'not-found' } : { kind: 'page', page };
    }
    case 'blog': {
      const blog = await storefront.blogs.get({ handle: named.handle });
      return blog === null ? { kind: 'not-found' } : { kind: 'blog', blog };
    }
    case 'article': {
      const article = await storefront.blogs.article(
        { handle: named.parent ?? '' },
        { handle: named.handle },
      );
      return article === null ? { kind: 'not-found' } : { kind: 'article', article };
    }
    case 'policy': {
      const type = policyTypeOf(named.handle);
      const policy = type === null ? null : await storefront.policies.get(type);
      return policy === null ? { kind: 'not-found' } : { kind: 'policy', policy };
    }
  }
}

/**
 * A page's own metadata (P3.8.1, `metadata.ts`): its title, description, canonical address, Open
 * Graph and robots. A draft keeps its layout's `noindex, nofollow`.
 */
export async function storePageMetadata({
  storeId,
  previewToken,
  segments,
  searchParams,
}: StoreParams & {
  readonly segments: readonly string[] | undefined;
  readonly searchParams: Readonly<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const load = await storeSnapshot(storeId, previewToken);
  if (load.kind !== 'ready') return {};
  const { store } = load.snapshot;
  const match = matchRoute(placeOf(segments).segments);
  const { storefront } = storeRequest(storeId, previewToken);
  const [subject, { settings }] = await Promise.all([
    subjectOf(storefront, match),
    storeLayout(storeId, previewToken, load.snapshot),
  ]);
  const metadata = pageMetadata(match, subject, {
    brand: brandImages(settings),
    query: queryOf(searchParams),
    store,
    origin: storeOrigin(store.primaryDomain),
    t: storeLanguage(load.snapshot).t,
  });
  return previewToken === null ? metadata : { ...metadata, robots: DRAFT_ROBOTS };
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
  const schema = snapshot.definition.manifest.settings;
  const script = scriptOf(locale);
  return (
    <html lang={locale} dir={direction} style={cssVariables(schema, settings, script)}>
      <body>
        <FontFaces fonts={fontsInUse(fontSettings(schema, settings), script)} script={script} />
        <ThemeStyles theme={snapshot.definition} />
        <CustomStyles css={settings.customCss} />
        {children}
        {/* Shoppers' Core Web Vitals, from live pages only (P3.10.5). */}
        {previewToken === null ? (
          <WebVitalsReporter sampleRate={env.WEB_VITALS_SAMPLE_RATE} />
        ) : null}
      </body>
    </html>
  );
}

/**
 * The faces of the curated fonts the settings choose (P3.8.5), as a stylesheet React puts in the
 * document's head before the theme's, and a preload of each font's upright face in the store's
 * script, which the browser fetches before it reaches any text. Files come from the store's own
 * origin, so no request leaves it for a font.
 */
export function FontFaces({
  fonts,
  script,
}: {
  readonly fonts: readonly FontId[];
  readonly script: FontScript;
}): JSX.Element | null {
  if (fonts.length === 0) return null;
  return (
    <>
      {fontPreloads(fonts, script).map((href) => (
        <link
          key={href}
          rel="preload"
          as="font"
          type="font/woff2"
          href={href}
          crossOrigin="anonymous"
        />
      ))}
      <style href={`sb-fonts-${fonts.join('-')}`} precedence="sb-fonts">
        {fontFaceCss(fonts)}
      </style>
    </>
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
  const lang = supportedLocale(null);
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
  const { [TEMPLATE_PARAMETER]: asked, ...query } = queryOf(searchParams);
  const request: PageRequest = {
    match: matchRoute(place.segments),
    path: place.path,
    query,
    // Only in a draft: the editor shows a template that nothing uses yet.
    template: previewToken === null ? null : (asked?.[0] ?? null),
  };
  const { storefront } = storeRequest(storeId, previewToken);
  const [page, subject] = await Promise.all([
    renderPage(load.snapshot, { storeId, previewToken }, request),
    subjectOf(storefront, request.match),
  ]);
  if (page === null) notFound();
  const tracking: Tracking = {
    ...(load.snapshot.store.tracking ?? UNSET_TRACKING),
    apps: appFrames(load.snapshot, pageOfSubject(request.match, subject)),
  };
  return (
    <>
      {page}
      <PageData snapshot={load.snapshot} match={request.match} subject={subject} />
      {/* Not a draft, nor the page that asks for the store's password. */}
      {previewToken === null && !isDoor(request.match) ? (
        <>
          <Visits
            path={place.path}
            product={subject.kind === 'product' ? viewedProduct(subject.product) : null}
            tracking={tracking}
            texts={consentTexts(load.snapshot.store, storeLanguage(load.snapshot).t)}
          />
          <script
            // Made of the storefront's own constants.
            // nosemgrep: typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml -- as above; `consent` picks one of two texts
            dangerouslySetInnerHTML={{ __html: askEarlyScript(tracking.consent) }} // eslint-disable-line @eslint-react/dom-no-dangerously-set-innerhtml
          />
        </>
      ) : null}
    </>
  );
}

/**
 * The page's structured data (P3.8.2), and a product's Open Graph type and price, which Next.js's
 * metadata cannot write: React places those `<meta>` elements in the document's head.
 */
function PageData({
  snapshot,
  match,
  subject,
}: {
  readonly snapshot: StoreSnapshot;
  readonly match: RouteMatch;
  readonly subject: PageSubject;
}): JSX.Element {
  const { store } = snapshot;
  const documents = structuredData(match, subject, {
    origin: storeOrigin(store.primaryDomain),
    store,
    t: storeLanguage(snapshot).t,
  });
  return (
    <>
      {subject.kind === 'product' ? <ProductOpenGraph product={subject.product} /> : null}
      {documents.map((document, index) => (
        <script
          // The documents of a page keep their order, and none is added or removed between renders.
          // eslint-disable-next-line @eslint-react/no-array-index-key
          key={index}
          type="application/ld+json"
          // `scriptJson` escapes every character that could end the script.
          // eslint-disable-next-line @eslint-react/dom-no-dangerously-set-innerhtml
          dangerouslySetInnerHTML={{ __html: scriptJson(document) }}
        />
      ))}
    </>
  );
}

/** `og:type` `product`, with the price of the variant shown first. */
function ProductOpenGraph({ product }: { readonly product: StorefrontProduct }): JSX.Element {
  const { amount, currency } = product.price;
  return (
    <>
      <meta property="og:type" content="product" />
      {isCurrencyCode(currency) ? (
        <>
          <meta property="product:price:amount" content={decimalAmount(money(amount, currency))} />
          <meta property="product:price:currency" content={currency} />
        </>
      ) : null}
    </>
  );
}

/** The theme's 404 template, for the page that was not found. */
export async function StoreNotFound(): Promise<JSX.Element | null> {
  const place = rememberedPlace();
  return place === null ? null : notFoundPage(place);
}

/**
 * A live page that does not exist, at the path `segments` give: the theme's 404 template, rendered
 * on the server. The proxy rewrites such a request here, with status 404 (`stores/live-page.ts`).
 */
export async function StoreMissingPage({
  storeId,
  segments,
}: {
  readonly storeId: string;
  readonly segments: readonly string[] | undefined;
}): Promise<JSX.Element | null> {
  return notFoundPage({ storeId, previewToken: null, path: placeOf(segments).path });
}

/** The metadata of a missing page: the 404 title, never indexed. */
export async function storeMissingMetadata(storeId: string): Promise<Metadata> {
  const load = await storeSnapshot(storeId, null);
  if (load.kind !== 'ready') return {};
  const { store } = load.snapshot;
  const { settings } = await storeLayout(storeId, null, load.snapshot);
  return pageMetadata(
    NOT_FOUND_ROUTE,
    { kind: 'not-found' },
    {
      brand: brandImages(settings),
      query: {},
      store,
      origin: storeOrigin(store.primaryDomain),
      t: storeLanguage(load.snapshot).t,
    },
  );
}

async function notFoundPage(place: RequestPlace): Promise<JSX.Element | null> {
  const load = await storeSnapshot(place.storeId, place.previewToken);
  if (load.kind === 'preview-refused') return null;
  return renderPage(load.snapshot, place, {
    match: NOT_FOUND_ROUTE,
    path: place.path,
    query: {},
  });
}

/** For a store whose answer was kept from before it said so. */
const UNSET_TRACKING: Tracking = {
  consent: 'where_required',
  googleAnalyticsId: '',
  metaPixelId: '',
  tagManagerId: '',
};

function isDoor(match: RouteMatch): boolean {
  return match.kind === 'template' && match.templateKey === 'password';
}

async function renderPage(
  snapshot: StoreSnapshot,
  { storeId, previewToken }: StoreParams,
  request: PageRequest,
): Promise<JSX.Element | null> {
  const { api, storefront, draft } = storeRequest(storeId, previewToken);
  const [page, layout] = await Promise.all([
    loadPage(api, storefront, snapshot, request, invalidTemplate(storeId)),
    storeLayout(storeId, previewToken, snapshot),
  ]);
  if (page.kind === 'not-found') return null;
  const { t, locale } = storeLanguage(snapshot);
  // The page that asks for the password stands alone: every link of the groups leads back to it.
  const { header, footer } = isDoor(request.match) ? { header: null, footer: null } : layout;
  const script = scriptOf(locale);
  const styles = pageStyles(
    [
      ['group.header', header],
      [page.route.templateKey, page.template],
      ['group.footer', footer],
    ],
    script,
    fontsInUse(fontSettings(snapshot.definition.manifest.settings, layout.settings), script),
  );
  setRenderContext(
    snapshot,
    layout.settings,
    previewToken,
    pageOf(page.route.templateKey, page.route.resource?.id ?? null),
    styles.marksSettings,
  );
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
      <FontFaces fonts={styles.fonts} script={script} />
      <StyleDefinitions css={styles.definitions} />
      {header === null ? null : (
        <TemplateSections template={header} templateKey="group.header" options={options} />
      )}
      <main
        id="main-content"
        {...(draft ? { [EDITOR_ATTRIBUTES.template]: page.route.templateKey } : {})}
      >
        <TemplateSections
          template={page.template}
          templateKey={page.route.templateKey}
          options={options}
        />
      </main>
      {footer === null ? null : (
        <TemplateSections template={footer} templateKey="group.footer" options={options} />
      )}
      {styles.entering.length === 0 ? null : <Entrances selectors={styles.entering} />}
      {snapshot.store.showsPlatformBadge ? <PlatformBadge t={t} site={env.WEB_URL} /> : null}
    </>
  );
}
