// The resource a route names, looked up as shoppers see it: by the page that renders it, and by the
// proxy, which answers 404 before rendering when shoppers cannot see it (NFR-COMP-02).
import { POLICY_TYPES, type PolicyType } from '@sb/contracts';
import type { RouteResource, StorefrontClient, StorefrontProduct } from '@sb/theme-sdk';

import type { NamedResource } from '@sb/theme-sdk/runtime';

export type StorefrontMetafield = StorefrontProduct['metafields'][number];

/** The policy that `/policies/{handle}` names; `null` for a type there is not. */
export function policyTypeOf(handle: string): PolicyType | null {
  return POLICY_TYPES.find((type) => type === handle) ?? null;
}

/** A resource with the alternate template it asks for (THM-010), `null` for the usual one. */
export interface FoundResource {
  readonly resource: RouteResource;
  readonly templateSuffix: string | null;
  /** The custom data shoppers can be shown (CAT-010): of a product or collection. */
  readonly metafields: readonly StorefrontMetafield[];
}

/** A resource the route names, looked up; `null` when shoppers cannot see it. */
export async function lookUpResource(
  storefront: StorefrontClient,
  named: NamedResource,
): Promise<FoundResource | null> {
  const { type } = named;
  const shown = (
    found: {
      readonly id: string;
      readonly handle: string;
      readonly templateSuffix: string | null;
      readonly metafields?: readonly StorefrontMetafield[];
    } | null,
  ): FoundResource | null =>
    found === null
      ? null
      : {
          resource: { type, id: found.id, handle: found.handle },
          templateSuffix: found.templateSuffix,
          metafields: found.metafields ?? [],
        };
  switch (type) {
    case 'product':
      return shown(await storefront.products.get({ handle: named.handle }));
    case 'collection':
      return shown(await storefront.collections.get({ handle: named.handle }));
    case 'page':
      return shown(await storefront.pages.get({ handle: named.handle }));
    case 'blog':
      return shown(await storefront.blogs.get({ handle: named.handle }));
    case 'article': {
      const article = await storefront.blogs.article(
        { handle: named.parent ?? '' },
        { handle: named.handle },
      );
      if (article === null) return null;
      const { id, handle, blog, templateSuffix } = article;
      return {
        resource: { type, id, handle, blog: { id: blog.id, handle: blog.handle } },
        templateSuffix,
        metafields: [],
      };
    }
    case 'policy': {
      const policyType = policyTypeOf(named.handle);
      const policy = policyType === null ? null : await storefront.policies.get(policyType);
      // Its type names it, as an identifier and in its address.
      return policy === null
        ? null
        : {
            resource: { type, id: policy.type, handle: policy.type },
            templateSuffix: null,
            metafields: [],
          };
    }
  }
}
