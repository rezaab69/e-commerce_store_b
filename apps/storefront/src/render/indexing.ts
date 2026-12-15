// What search engines are told about listing pages (P3.7.4; storefront §6 step 8): a collection
// filtered, sorted or past its first page is a view of the collection, so it is not indexed and
// names the collection as its canonical page; links on it are still followed. Search results are
// never indexed. Other pages get their canonical URLs and the rest of their metadata with
// P3-WP8 (P3.8.1).
import type { Metadata } from 'next';

import { LISTING_PARAMETERS } from '@sb/theme-sdk/runtime';

import { storeOrigin } from '../env.ts';
import type { RouteMatch } from './routes.ts';

const VIEW: Metadata['robots'] = { index: false, follow: true };

/**
 * The robots and canonical metadata of a live page at `path` with `query` on a store whose
 * primary domain is `domain`; nothing for pages P3-WP8 will describe.
 */
export function listingIndexing(
  match: RouteMatch,
  {
    path,
    query,
    domain,
  }: {
    readonly path: string;
    readonly query: Readonly<Record<string, readonly string[]>>;
    readonly domain: string;
  },
): Metadata {
  if (match.kind !== 'template') return {};
  if (match.templateKey === 'search') return { robots: VIEW };
  if (match.templateKey !== 'collection') return {};
  const isView = LISTING_PARAMETERS.some((name) => (query[name] ?? []).length > 0);
  return {
    alternates: { canonical: `${storeOrigin(domain)}${path}` },
    ...(isView ? { robots: VIEW } : {}),
  };
}
