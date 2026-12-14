// Responses clients may keep (API design §10.3; storefront §8): every read of the Storefront API
// carries an `ETag` of its content, the cache tags of what it shows and its own `Cache-Control`, and
// a request with the `ETag` it already has answers 304. Responses are `private`: the URL does not
// name the store, the credential does, so a cache shared between stores must not keep them. The
// storefront server keeps them by tag in its own cache instead.
import { createHash } from 'node:crypto';

import { type CacheTag, CACHE_TAGS_HEADER } from '@sb/contracts';

/**
 * How long a response may be used without asking again.
 *
 * - `tagged`: changes announce themselves through its tags; everyone else revalidates.
 * - `brief`: for answers no tag covers, such as a filtered page of the search engine.
 * - `never`: drafts.
 */
type Freshness = 'tagged' | 'brief' | 'never';

const CACHE_CONTROL: Readonly<Record<Freshness, string>> = Object.freeze({
  tagged: 'private, no-cache',
  brief: 'private, max-age=30',
  never: 'private, no-store',
});

const CACHEABLE = Symbol('sb:cacheable');

/** A response body with what its caching needs. */
export interface Cacheable<T> {
  readonly [CACHEABLE]: true;
  readonly body: T;
  readonly tags: readonly CacheTag[];
  readonly freshness: Freshness;
}

/** What the handler of a `cacheable` route returns. */
export function cacheable<T>(
  body: T,
  caching: { readonly tags: readonly CacheTag[]; readonly freshness: Freshness },
): Cacheable<T> {
  return {
    [CACHEABLE]: true,
    body,
    tags: [...new Set(caching.tags)],
    freshness: caching.freshness,
  };
}

export function isCacheable(value: unknown): value is Cacheable<unknown> {
  return typeof value === 'object' && value !== null && CACHEABLE in value;
}

/**
 * The `ETag` of a serialized body. Weak: a proxy that compresses the response keeps it, since the
 * content is the same.
 */
export function contentEtag(body: unknown): string {
  return `W/"${createHash('sha256').update(JSON.stringify(body)).digest('base64url')}"`;
}

/** Whether `If-None-Match` names the `ETag`, compared weakly (RFC 9110 §13.1.2). */
export function matchesEtag(ifNoneMatch: string | undefined, etag: string): boolean {
  if (ifNoneMatch === undefined) return false;
  if (ifNoneMatch.trim() === '*') return true;
  const opaque = etag.replace(/^W\//, '');
  return ifNoneMatch
    .split(',')
    .some((candidate) => candidate.trim().replace(/^W\//, '') === opaque);
}

export function cachingHeaders({
  tags,
  freshness,
}: Pick<Cacheable<unknown>, 'tags' | 'freshness'>): Record<string, string> {
  return {
    'cache-control': CACHE_CONTROL[freshness],
    ...(tags.length === 0 ? {} : { [CACHE_TAGS_HEADER]: tags.join(',') }),
  };
}
