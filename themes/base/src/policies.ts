// The store's policies in the theme's words (CNT-005): their pages are titled, and the footer links
// to them, by type.
import type { StoreInfo } from '@sb/theme-sdk';

export type PolicyType = StoreInfo['policies'][number];

export const POLICY_TITLES = {
  refund: 'policies.refund',
  privacy: 'policies.privacy',
  terms: 'policies.terms',
  shipping: 'policies.shipping',
} as const satisfies Readonly<Record<PolicyType, string>>;

/** The type an address names: `/policies/{type}`. */
export function policyTypeOf(handle: string): PolicyType | null {
  return Object.keys(POLICY_TITLES).find((type): type is PolicyType => type === handle) ?? null;
}
