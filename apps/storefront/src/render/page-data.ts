// What a store page is rendered from (storefront §6 steps 4 and 5; P3.4.2, P3.4.3): the store and
// its theme, the resource the route names, and the template and section groups, upgraded, checked
// and resolved: defaults applied, and image and link settings turned into what components
// receive. Everything comes from the Storefront API; nothing here renders.
import { ApiError } from '@sb/api-client';
import type { StorefrontClient, ThemeDefinition, TemplateKey } from '@sb/theme-sdk';
import type { RouteContext, RouteResource } from '@sb/theme-sdk';
import {
  linkKey,
  type References,
  referencesOf,
  type ResolvedTemplate,
  resolveTemplate,
  resolveThemeSettings,
  type TemplateDocument,
  templateDocumentSchema,
  upgradeTemplate,
} from '@sb/theme-sdk/document';

import type { StoreApi } from '../data/store-api.ts';
import type { StoreProfile } from '../stores/host.ts';
import type { NamedResource, RouteMatch } from './routes.ts';
import { loadTheme } from './themes.ts';

type ThemeAnswer = Awaited<ReturnType<StoreApi['getStorefrontTheme']>>;
type StorefrontImage = ThemeAnswer['images'][number];

export interface StoreSnapshot {
  readonly store: StoreProfile;
  readonly theme: ThemeAnswer;
  readonly definition: ThemeDefinition;
}

export type StoreLoad =
  | { readonly kind: 'ready'; readonly snapshot: StoreSnapshot }
  /** The preview token is invalid, has expired, or names a theme the store does not have. */
  | { readonly kind: 'preview-refused' };

/**
 * The store and the theme to render: the published one, or the draft the API's client previews.
 *
 * @throws {Error} when this storefront does not ship the store's theme, and the client's
 *   `ApiError` when the API cannot answer.
 */
export async function loadStore(
  api: StoreApi,
  { draft }: { readonly draft: boolean },
): Promise<StoreLoad> {
  let answers: [StoreProfile, ThemeAnswer];
  try {
    answers = await Promise.all([api.getStorefrontStore(), api.getStorefrontTheme()]);
  } catch (error) {
    if (draft && error instanceof ApiError && (error.status === 401 || error.status === 404)) {
      return { kind: 'preview-refused' };
    }
    throw error;
  }
  const [store, theme] = answers;
  const definition = await loadTheme(theme);
  if (definition === null) {
    throw new Error(
      `This storefront does not ship major ${String(theme.major)} of the theme ${theme.slug}`,
    );
  }
  return { kind: 'ready', snapshot: { store, theme, definition } };
}

/** A template as the API answers it: its document, and the library images its settings name. */
export interface TemplateAnswer {
  readonly document: TemplateDocument;
  readonly images: readonly StorefrontImage[];
}

/**
 * One template of the theme; `null` when the theme has none of that key. A document the runtime
 * cannot read renders as an empty template, and `onInvalid` reports it.
 */
export async function loadTemplate(
  api: StoreApi,
  key: TemplateKey,
  onInvalid: (key: TemplateKey) => void,
): Promise<TemplateAnswer | null> {
  let answer: Awaited<ReturnType<StoreApi['getStorefrontTemplate']>>;
  try {
    answer = await api.getStorefrontTemplate({ params: { key } });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
  const upgraded = upgradeTemplate(answer.document);
  const parsed = upgraded.ok ? templateDocumentSchema.safeParse(upgraded.value) : null;
  if (parsed?.success !== true) {
    onInvalid(key);
    return { document: { schemaVersion: 1, sections: {}, order: [] }, images: [] };
  }
  return { document: parsed.data, images: answer.images };
}

/**
 * What image and link settings name, looked up: images from what the API answered with the
 * documents and the theme, resources through the data client, which finds only what shoppers may
 * see. A link to a page or a blog stays unresolved until the API has them (P5).
 */
async function lookUpReferences(
  snapshot: StoreSnapshot,
  storefront: StorefrontClient,
  {
    templates,
    withSettings,
  }: {
    readonly templates: readonly TemplateAnswer[];
    readonly withSettings: boolean;
  },
): Promise<References> {
  const request = referencesOf(snapshot.definition.manifest, {
    templates: templates.map(({ document }) => document),
    ...(withSettings ? { settings: snapshot.theme.settings } : {}),
  });
  const available = [...templates.flatMap(({ images }) => images), ...snapshot.theme.images];
  const images = new Map(
    available
      .filter(({ id }) => request.mediaIds.includes(id))
      .map((image) => [image.id, image] as const),
  );
  const idsOf = (type: string) =>
    request.links.flatMap((link) => (link.type === type ? [link.id] : []));
  const [products, collections] = await Promise.all([
    storefront.products.list(idsOf('product')),
    storefront.collections.list(idsOf('collection')),
  ]);
  const links = new Map<string, string>([
    ...products.map(
      ({ id, handle }) =>
        [linkKey({ type: 'product', id }), `/products/${encodeURIComponent(handle)}`] as const,
    ),
    ...collections.map(
      ({ id, handle }) =>
        [
          linkKey({ type: 'collection', id }),
          `/collections/${encodeURIComponent(handle)}`,
        ] as const,
    ),
  ]);
  return { images, links };
}

/** A resource the route names, looked up; `null` when shoppers cannot see it. */
async function lookUpResource(
  storefront: StorefrontClient,
  named: NamedResource,
): Promise<RouteResource | null> {
  const found = await (async () => {
    switch (named.type) {
      case 'product':
        return storefront.products.get({ handle: named.handle });
      case 'collection':
        return storefront.collections.get({ handle: named.handle });
      case 'page':
        return storefront.pages.get({ handle: named.handle });
      case 'blog':
      case 'article':
      case 'policy':
        // They come with content (P5).
        return null;
    }
  })();
  return found === null ? null : { type: named.type, id: found.id, handle: found.handle };
}

export type PageLoad =
  | {
      readonly kind: 'page';
      readonly template: ResolvedTemplate;
      readonly route: RouteContext;
    }
  | { readonly kind: 'not-found' };

export interface PageRequest {
  readonly match: RouteMatch;
  /** The path as the shopper sees it, starting with `/`. */
  readonly path: string;
  /** Every value of each query parameter, in the order the address gives them. */
  readonly query: Readonly<Record<string, readonly string[]>>;
}

/** The first value of each parameter, as `RouteContext.searchParams` gives them. */
function firstValues(
  query: Readonly<Record<string, readonly string[]>>,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(query).flatMap(([name, values]) =>
      values[0] === undefined ? [] : [[name, values[0]] as const],
    ),
  );
}

/** The template of a route, resolved, with the route's context for loaders. */
export async function loadPage(
  api: StoreApi,
  storefront: StorefrontClient,
  snapshot: StoreSnapshot,
  { match, path, query }: PageRequest,
  onInvalid: (key: TemplateKey) => void,
): Promise<PageLoad> {
  if (match.kind === 'not-found') return { kind: 'not-found' };
  const [resource, template] = await Promise.all([
    match.resource === null ? null : lookUpResource(storefront, match.resource),
    loadTemplate(api, match.templateKey, onInvalid),
  ]);
  if ((match.resource !== null && resource === null) || template === null) {
    return { kind: 'not-found' };
  }
  return {
    kind: 'page',
    template: await resolved(snapshot, storefront, template),
    route: {
      templateKey: match.templateKey,
      path,
      resource,
      searchParams: match.readsQuery ? firstValues(query) : {},
      query: match.readsQuery ? query : {},
    },
  };
}

async function resolved(
  snapshot: StoreSnapshot,
  storefront: StorefrontClient,
  template: TemplateAnswer,
): Promise<ResolvedTemplate> {
  const references = await lookUpReferences(snapshot, storefront, {
    templates: [template],
    withSettings: false,
  });
  return resolveTemplate(template.document, snapshot.definition.manifest, references);
}

export interface LayoutLoad {
  readonly settings: Readonly<Record<string, unknown>>;
  readonly header: ResolvedTemplate | null;
  readonly footer: ResolvedTemplate | null;
}

/** The theme's global settings and both section groups, resolved. */
export async function loadLayout(
  api: StoreApi,
  storefront: StorefrontClient,
  snapshot: StoreSnapshot,
  onInvalid: (key: TemplateKey) => void,
): Promise<LayoutLoad> {
  const [header, footer] = await Promise.all([
    loadTemplate(api, 'group.header', onInvalid),
    loadTemplate(api, 'group.footer', onInvalid),
  ]);
  const groups = [header, footer].filter((group) => group !== null);
  const references = await lookUpReferences(snapshot, storefront, {
    templates: groups,
    withSettings: true,
  });
  const { manifest } = snapshot.definition;
  return {
    settings: resolveThemeSettings(snapshot.theme.settings, manifest, references),
    header: header === null ? null : resolveTemplate(header.document, manifest, references),
    footer: footer === null ? null : resolveTemplate(footer.document, manifest, references),
  };
}

/** The route of the theme's 404 template, which renders every page that is not found. */
export const NOT_FOUND_ROUTE: RouteMatch = {
  kind: 'template',
  templateKey: '404',
  resource: null,
  cacheClass: 'public',
  readsQuery: false,
};
