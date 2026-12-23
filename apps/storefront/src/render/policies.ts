// The store's policies in the platform's own words (CNT-005): the metadata of their pages, the
// sitemap and the links of the checkout. A theme titles them from its own catalog.
import type { PolicyType } from '@sb/contracts';

export const POLICY_TITLES = {
  refund: 'storefront.policies.refund',
  privacy: 'storefront.policies.privacy',
  terms: 'storefront.policies.terms',
  shipping: 'storefront.policies.shipping',
} as const satisfies Readonly<Record<PolicyType, string>>;

export function policyPath(type: PolicyType): string {
  return `/policies/${type}`;
}
