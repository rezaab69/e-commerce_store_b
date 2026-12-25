// The store's forms for shoppers (CNT-006): the paths on its own host where they are sent, and what the
// store answers. Shared by the hook, the themes' markup and the storefront.

/** Where each form is posted, on the store's own host. */
export const SHOPPER_FORM_PATHS = Object.freeze({
  contact: '/forms/contact',
  newsletter: '/forms/newsletter',
} as const);

export type ShopperFormName = keyof typeof SHOPPER_FORM_PATHS;

/**
 * The form of the password page (TEN-007), which a theme writes as plain markup: where it is posted,
 * the name of its field, and what the page's address carries after a wrong password.
 */
export const STORE_PASSWORD_FORM = Object.freeze({
  page: '/password',
  action: '/password/open',
  field: 'password',
  refusedParameter: 'wrong',
} as const);

/**
 * A field no shopper sees or fills, which programs that fill every field do. Themes render it with
 * `HoneypotField`; the storefront drops what has it filled in, and says that it was sent.
 */
export const HONEYPOT_FIELD = 'website';

/** What became of a form that was sent. */
export type ShopperFormOutcome =
  | 'sent'
  /** A field is missing or wrong. */
  | 'invalid'
  /** Too many were sent lately. */
  | 'limited'
  | 'failed';

const OUTCOMES: readonly unknown[] = ['sent', 'invalid', 'limited', 'failed'];

/** The outcome in an answer of the store; anything else is a failure. */
export function shopperFormOutcome(answer: unknown): ShopperFormOutcome {
  const outcome =
    typeof answer === 'object' && answer !== null && 'outcome' in answer ? answer.outcome : null;
  // Verified boundary: one of the outcomes above.
  return OUTCOMES.includes(outcome) ? (outcome as ShopperFormOutcome) : 'failed';
}
