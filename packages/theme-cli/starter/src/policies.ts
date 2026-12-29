import type { StoreInfo } from '@sb/theme-sdk';

type PolicyType = StoreInfo['policies'][number];

/** The titles of the store's policies: the platform keeps their text, the theme names them. */
export const POLICY_TITLES = {
  refund: 'policies.refund',
  privacy: 'policies.privacy',
  terms: 'policies.terms',
  shipping: 'policies.shipping',
} as const satisfies Readonly<Record<PolicyType, string>>;

export function policyTypeOf(handle: string): PolicyType | null {
  return Object.keys(POLICY_TITLES).find((type): type is PolicyType => type === handle) ?? null;
}
