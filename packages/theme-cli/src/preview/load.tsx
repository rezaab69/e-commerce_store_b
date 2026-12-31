// What a page of the preview shows (THM-016): the route's template from the theme's folder, with
// the sample store's data or that of a store behind its Storefront API.
import type { ThemeDefinition } from '@sb/theme-sdk';
import type { RouteContext, StorefrontClient, TemplateKey } from '@sb/theme-sdk';
import {
  NO_REFERENCES,
  presetSlug,
  type ResolvedTemplate,
  resolveTemplate,
  resolveThemeSettings,
  type TemplateDocument,
} from '@sb/theme-sdk/document';
import {
  loadSection,
  matchRoute,
  type NamedResource,
  pathSegments,
  SAMPLE,
  sampleReferences,
  sampleStorefront,
  styleVariables,
  withSampleSettings,
} from '@sb/theme-sdk/runtime';
import type { ReactNode } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';

import { configure, Page, type PreviewPage, type PreviewSection, propsOf } from './page.tsx';

type Templates = Readonly<Record<string, TemplateDocument>>;
type StoreFields = Pick<PreviewPage, 'store' | 'currency' | 'timeZone'>;

/** Where the pages' data comes from. */
export interface PreviewSource extends StoreFields {
  readonly storefront: StorefrontClient;
  /** Whether settings without a value get the sample store's pictures and products. */
  readonly isSample: boolean;
}

export const sampleSource = (store: PreviewPage['store']): PreviewSource => ({
  storefront: sampleStorefront(),
  isSample: true,
  store,
  // The sample store's prices are in dollars.
  currency: 'USD',
  timeZone: 'UTC',
});

type Resource = RouteContext['resource'];

/** The resource an address names; `null` when the store has none of that name. */
async function lookUp(
  { blogs, collections, pages, policies, products }: StorefrontClient,
  { type, handle, parent = '' }: NamedResource,
): Promise<Resource> {
  if (type === 'article') {
    const article = await blogs.article({ handle: parent }, { handle });
    return article === null
      ? null
      : { type, id: article.id, handle, blog: { id: article.blog.id, handle: parent } };
  }
  if (type === 'policy') {
    const known = SAMPLE.policies.find((policy) => policy === handle);
    const policy = known === undefined ? null : await policies.get(known);
    return policy === null ? null : { type, id: handle, handle };
  }
  const reference = { handle };
  const found = await { blog: blogs, collection: collections, page: pages, product: products }[
    type
  ].get(reference);
  return found === null ? null : { type, id: found.id, handle };
}

async function routeOf(url: URL, storefront: StorefrontClient): Promise<RouteContext> {
  const match = matchRoute(pathSegments(url.pathname) ?? ['']);
  const resource =
    match.kind === 'template' && match.resource !== null
      ? await lookUp(storefront, match.resource)
      : null;
  const isMissing = match.kind === 'not-found' || (match.resource !== null && resource === null);
  const query = Object.fromEntries(
    [...new Set(url.searchParams.keys())].map((name) => [name, url.searchParams.getAll(name)]),
  );
  return {
    templateKey: isMissing ? '404' : match.templateKey,
    path: url.pathname,
    resource: isMissing ? null : resource,
    query,
    searchParams: Object.fromEntries(
      Object.entries(query).map(([name, [value = '']]) => [name, value]),
    ),
  };
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? (error.stack ?? error.message) : String(error);

/** A section's data, and its markup when only the server can make it. */
async function sectionOf(
  theme: ThemeDefinition,
  section: ResolvedTemplate['sections'][number],
  route: RouteContext,
  storefront: StorefrontClient,
): Promise<PreviewSection> {
  const definition = theme.sections[section.type];
  if (definition === undefined) {
    return { section, data: null, html: null, problem: 'The theme has no such section' };
  }
  const { settings, blocks } = section;
  const outcome = await loadSection(definition, { settings, blocks, storefront, route });
  if (outcome.status === 'failed') {
    return { section, data: null, html: null, problem: messageOf(outcome.error) };
  }
  if (outcome.status === 'timed_out') {
    return { section, data: null, html: null, problem: 'The loader took too long' };
  }
  const { data } = outcome;
  // Verified boundary: the settings were resolved by this section's schema.
  const Section = definition.Component as (props: object) => ReactNode | Promise<ReactNode>;
  try {
    const node = Section(propsOf(section, data, route));
    const html = node instanceof Promise ? renderToStaticMarkup(await node) : null;
    return { section, data, html, problem: null };
  } catch (error) {
    return { section, data: null, html: null, problem: messageOf(error) };
  }
}

export interface PreviewRequest {
  readonly theme: ThemeDefinition;
  readonly templates: Templates;
  readonly source: PreviewSource;
  readonly url: URL;
  readonly locale: string;
  /** The slug of a style preset; the theme's defaults for any other word. */
  readonly style: string;
}

export interface RenderedPage {
  readonly status: 200 | 404;
  readonly html: string;
  readonly page: PreviewPage;
  /** Custom properties of the document, from the theme's settings. */
  readonly variables: Readonly<Record<string, string>>;
}

export async function renderPage({
  theme,
  templates,
  source: { storefront, isSample, ...store },
  url,
  locale,
  style,
}: PreviewRequest): Promise<RenderedPage> {
  const { manifest } = theme;
  const references = isSample ? sampleReferences() : NO_REFERENCES;
  const preset = manifest.stylePresets.find(({ name }) => presetSlug(name) === style);
  const settings = resolveThemeSettings(preset?.settings ?? {}, manifest, references);
  const route = await routeOf(url, storefront);
  const keys: readonly TemplateKey[] =
    route.templateKey === 'password'
      ? ['password']
      : ['group.header', route.templateKey, 'group.footer'];
  const fields = { ...store, locale, settings, route };
  configure(theme, fields);
  const sections = await Promise.all(
    keys.flatMap((key) => {
      const stored = templates[key];
      if (stored === undefined) return [];
      const document = isSample ? withSampleSettings(manifest, stored) : stored;
      return resolveTemplate(document, manifest, references).sections.map((section) =>
        sectionOf(theme, { ...section, id: `${key}-${section.id}` }, route, storefront),
      );
    }),
  );
  const page = { ...fields, sections };
  // Another request may have been prepared meanwhile, with another language.
  configure(theme, page);
  return {
    status: route.templateKey === '404' ? 404 : 200,
    html: renderToString(<Page theme={theme} page={page} />),
    page,
    variables: styleVariables(manifest.settings, settings),
  };
}
