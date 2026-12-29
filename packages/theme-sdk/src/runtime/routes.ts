// The storefront's route table (UX §8; storefront §6 step 4; P3.4.2): which template renders a
// path, which resource the path names, and the route's cache class. Themes decide the look; the
// platform fixes the routes.
import type { RouteResource } from '../definitions.ts';
import type { TemplateKey } from '../document/template.ts';

/** Storefront §8: how a route's pages may be cached. */
type CacheClass = 'public' | 'public-short' | 'private';

/** The resource a path names, by handle, before the runtime has looked it up. */
export interface NamedResource {
  readonly type: RouteResource['type'];
  readonly handle: string;
  /** For an article: the handle of its blog. */
  readonly parent?: string;
}

export type RouteMatch =
  | {
      readonly kind: 'template';
      readonly templateKey: TemplateKey;
      readonly resource: NamedResource | null;
      readonly cacheClass: CacheClass;
      /** Whether the page's sections read the query (search, a filtered collection). */
      readonly readsQuery: boolean;
    }
  | { readonly kind: 'not-found' };

function template(
  templateKey: TemplateKey,
  resource: NamedResource | null = null,
  {
    cacheClass = 'public',
    readsQuery = false,
  }: Partial<{
    cacheClass: CacheClass;
    readsQuery: boolean;
  }> = {},
): RouteMatch {
  return { kind: 'template', templateKey, resource, cacheClass, readsQuery };
}

const NOT_FOUND: RouteMatch = { kind: 'not-found' };

/**
 * A path's segments, decoded as Next.js gives them to a page, without a trailing empty one; `null`
 * when one does not decode.
 */
export function pathSegments(pathname: string): string[] | null {
  try {
    return pathname
      .split('/')
      .slice(1)
      .filter((segment, index, all) => !(segment === '' && index === all.length - 1))
      .map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
}

/** The route of a path's segments, decoded, without the store's prefix. */
export function matchRoute(segments: readonly string[]): RouteMatch {
  const [first, second, third, ...rest] = segments;
  if (rest.length > 0 || segments.some((segment) => segment === '')) return NOT_FOUND;
  switch (first) {
    case undefined:
      return template('index');
    case 'products':
      return second !== undefined && third === undefined
        ? template('product', { type: 'product', handle: second })
        : NOT_FOUND;
    case 'collections':
      if (second === undefined) return template('list-collections');
      return third === undefined
        ? template(
            'collection',
            { type: 'collection', handle: second },
            // Filtered and sorted views are short-lived (P3-WP7).
            { readsQuery: true },
          )
        : NOT_FOUND;
    case 'search':
      return second === undefined
        ? template('search', null, { cacheClass: 'public-short', readsQuery: true })
        : NOT_FOUND;
    case 'pages':
      return second !== undefined && third === undefined
        ? template('page', { type: 'page', handle: second })
        : NOT_FOUND;
    case 'blogs':
      if (second === undefined) return NOT_FOUND;
      return third === undefined
        ? // Its pages of older articles, and those with one tag, are in the query.
          template('blog', { type: 'blog', handle: second }, { readsQuery: true })
        : template('article', { type: 'article', handle: third, parent: second });
    case 'policies':
      return second !== undefined && third === undefined
        ? template('policy', { type: 'policy', handle: second })
        : NOT_FOUND;
    case 'cart':
      return second === undefined ? template('cart', null, { cacheClass: 'private' }) : NOT_FOUND;
    case 'password':
      // Its address says when the password given was wrong.
      return second === undefined
        ? template('password', null, { cacheClass: 'private', readsQuery: true })
        : NOT_FOUND;
    default:
      return NOT_FOUND;
  }
}
