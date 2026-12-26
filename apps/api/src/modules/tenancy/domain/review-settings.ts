// What a store does with reviews (CAT-011): whether it asks for them by email and when, and which wait
// for staff. Kept as the `reviews` document of `store_settings`, read here with a default for every
// part a store has not set.

/** The same list as the contract's (`@sb/contracts` review settings). */
const MODERATIONS = ['all', 'suspicious'] as const;
/** The same number as the contract's. */
const REQUEST_DAYS_MAX = 60;

export interface ReviewDocument {
  readonly requestEmails: boolean;
  /** After everything of the order was sent. */
  readonly requestAfterDays: number;
  /** Every review waits for staff, or only one that looks like spam. */
  readonly moderation: (typeof MODERATIONS)[number];
}

/** The document as stored, with the default for what is missing or malformed. */
export function readReviewDocument(stored: unknown): ReviewDocument {
  const document: Record<string, unknown> =
    typeof stored === 'object' && stored !== null ? { ...stored } : {};
  const days = document.requestAfterDays;
  return {
    requestEmails: document.requestEmails === true,
    requestAfterDays:
      typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= REQUEST_DAYS_MAX
        ? days
        : 14,
    moderation: MODERATIONS.find((known) => known === document.moderation) ?? 'all',
  };
}
