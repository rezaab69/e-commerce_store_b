// The resource a route names, looked up as shoppers see it: by the page that renders it, and by the
// proxy, which answers 404 before rendering when shoppers cannot see it (NFR-COMP-02).
import { POLICY_TYPES, type PolicyType } from '@sb/contracts';
import type { RouteResource, StorefrontClient } from '@sb/theme-sdk';

import type { NamedResource } from './routes.ts';

/** The policy that `/policies/{handle}` names; `null` for a type there is not. */
export function policyTypeOf(handle: string): PolicyType | null {
  return POLICY_TYPES.find((type) => type === handle) ?? null;
}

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
        // They come with content (P5).
        return null;
      case 'policy': {
        const type = policyTypeOf(named.handle);
        const policy = type === null ? null : await storefront.policies.get(type);
        // Its type names it, as an identifier and in its address.
        return policy === null ? null : { id: policy.type, handle: policy.type };
      }
    }
  })();
  return found === null ? null : { type: named.type, id: found.id, handle: found.handle };
}
