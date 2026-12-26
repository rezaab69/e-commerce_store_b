// What a store tells crawlers (P3.8.3): `robots.txt`, and its sitemaps, in the Sitemaps protocol
// (sitemaps.org). `/sitemap.xml` is an index of the store's maps: one of the pages that name no
// resource, and the products and the collections in maps of `SITEMAP_PAGE_SIZE` addresses each, as
// the Storefront API pages them. A store that is suspended, closed or not ready answers neither:
// the proxy answers every address of such a store with its platform page.
import { type PolicyType, SITEMAP_PAGE_SIZE, SITEMAP_RESOURCES } from '@sb/contracts';

import { policyPath } from './policies.ts';

type SitemapResource = (typeof SITEMAP_RESOURCES)[number];

/** A map the index lists: the pages without a resource, or a page of one kind of resource. */
export type SitemapFile =
  | { readonly kind: 'pages' }
  | { readonly kind: 'resource'; readonly resource: SitemapResource; readonly page: number };

/** The address of one of a store's maps, as `sitemapFileAt` reads it back. */
export function sitemapPath(file: SitemapFile): string {
  return file.kind === 'pages'
    ? '/sitemap/pages.xml'
    : `/sitemap/${file.resource}-${String(file.page)}.xml`;
}

const MAP_ADDRESS =
  /^\/sitemap\/(?:(pages)|(products|collections|pages|blogs|articles)-([1-9]\d{0,4}))\.xml$/u;

/** The map at `pathname`; `null` for any other address. */
export function sitemapFileAt(pathname: string): SitemapFile | null {
  const match = MAP_ADDRESS.exec(pathname);
  if (match === null) return null;
  const [, pages, resource, page] = match;
  if (pages !== undefined) return { kind: 'pages' };
  return { kind: 'resource', resource: resource as SitemapResource, page: Number(page) };
}

/** The paths crawlers are asked to stay out of: pages of no use in a search engine's results. */
const PRIVATE_PATHS = ['/search', '/cart', '/checkout', '/account', '/orders'];

/** The store's `robots.txt` at `origin`. */
export function robotsTxt(
  origin: string,
  { isOpen = true }: { readonly isOpen?: boolean } = {},
): string {
  // A store behind a password has nothing for crawlers yet (TEN-007).
  if (!isOpen) return ['User-agent: *', 'Disallow: /', ''].join('\n');
  return [
    'User-agent: *',
    ...PRIVATE_PATHS.map((path) => `Disallow: ${path}`),
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';
const NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9';

const XML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

export function xmlText(text: string): string {
  return text.replaceAll(/[&<>"']/gu, (character) => XML_ESCAPES[character] ?? character);
}

/** The index of the store's maps, given how many products and collections it shows. */
export function sitemapIndex(
  origin: string,
  counts: Readonly<Record<SitemapResource, number>>,
): string {
  const files: SitemapFile[] = [{ kind: 'pages' }];
  for (const resource of SITEMAP_RESOURCES) {
    const pages = Math.ceil(counts[resource] / SITEMAP_PAGE_SIZE);
    for (let page = 1; page <= pages; page += 1) files.push({ kind: 'resource', resource, page });
  }
  const entries = files.map(
    (file) => `<sitemap><loc>${xmlText(`${origin}${sitemapPath(file)}`)}</loc></sitemap>`,
  );
  return `${XML_DECLARATION}\n<sitemapindex xmlns="${NAMESPACE}">\n${entries.join('\n')}\n</sitemapindex>\n`;
}

export interface SitemapUrl {
  /** The path, starting with `/`, its segments encoded. */
  readonly path: string;
  /** When the page last changed, as an ISO 8601 timestamp; `null` when unknown. */
  readonly updatedAt: string | null;
}

/** A map of `urls` at `origin`. */
export function urlSet(origin: string, urls: readonly SitemapUrl[]): string {
  const entries = urls.map(({ path, updatedAt }) => {
    const lastmod = updatedAt === null ? '' : `<lastmod>${xmlText(updatedAt)}</lastmod>`;
    return `<url><loc>${xmlText(`${origin}${path}`)}</loc>${lastmod}</url>`;
  });
  return `${XML_DECLARATION}\n<urlset xmlns="${NAMESPACE}">\n${entries.join('\n')}\n</urlset>\n`;
}

/** The pages the Storefront API lists no entries for: home, the collections and the policies. */
export function sitemapPages(policies: readonly PolicyType[]): readonly SitemapUrl[] {
  return ['/', '/collections', ...policies.map(policyPath)].map((path) => ({
    path,
    updatedAt: null,
  }));
}

/** The path of a resource's page; an article's handle follows that of its blog. */
export function resourcePath(resource: SitemapResource, handle: string): string {
  const root = resource === 'articles' ? 'blogs' : resource;
  return `/${root}/${handle.split('/').map(encodeURIComponent).join('/')}`;
}
