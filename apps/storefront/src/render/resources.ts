// The resource a route names, looked up as shoppers see it: by the page that renders it, and by the
// proxy, which answers 404 before rendering when shoppers cannot see it (NFR-COMP-02).
import type { RouteResource, StorefrontClient } from '@sb/theme-sdk';

import type { NamedResource } from './routes.ts';

/** A resource the route names, looked up; `null` when shoppers cannot see it. */
export async function lookUpResource(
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
