// A store's policies (CNT-005): one text per type. A policy nobody has saved reads as an empty one,
// and one without any text is not shown to shoppers.

/** The same list as the contract's, in the order policies are shown; a test checks it. */
export const POLICY_TYPES = ['refund', 'privacy', 'terms', 'shipping'] as const;

export type PolicyType = (typeof POLICY_TYPES)[number];

export interface Policy {
  readonly type: PolicyType;
  readonly bodyHtml: string;
  readonly version: number;
  /** `null` until it is saved for the first time. */
  readonly updatedAt: Date | null;
}

/** The version of a policy nobody has saved. */
export const UNSAVED_VERSION = 1;

export function unsavedPolicy(type: PolicyType): Policy {
  return { type, bodyHtml: '', version: UNSAVED_VERSION, updatedAt: null };
}

/** Whether sanitized `html` says anything: an emptied editor may leave its elements behind. */
export function hasText(html: string): boolean {
  return html.replaceAll(/<[^>]*>|&nbsp;|\s/gu, '') !== '';
}
