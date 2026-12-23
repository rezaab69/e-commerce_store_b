// Settings → Checkout (CHK-011): what the checkout asks of a shopper. Kept as the `checkout`
// document of `store_settings`, read here with a default for every part a store has not set.

/** The same list as the contract's (`@sb/contracts` settings). */
export const FIELD_RULES = ['hidden', 'optional', 'required'] as const;

type FieldRule = (typeof FIELD_RULES)[number];

export interface CheckoutDocument {
  readonly phone: FieldRule;
  readonly company: FieldRule;
  /** Whether the shopper may write a note to the merchant. */
  readonly orderNotes: boolean;
  /** Whether the shopper is offered marketing email; the box is never ticked for them. */
  readonly marketingOptIn: boolean;
  /** Whether the shopper has to accept the store's terms before paying. */
  readonly termsRequired: boolean;
}

export const DEFAULT_CHECKOUT: CheckoutDocument = Object.freeze({
  phone: 'optional',
  company: 'hidden',
  orderNotes: false,
  marketingOptIn: true,
  termsRequired: false,
});

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/** The document as stored, with the default for what is missing or malformed. */
export function readCheckoutDocument(stored: unknown): CheckoutDocument {
  const document = isRecord(stored) ? stored : {};
  const rule = (value: unknown, fallback: FieldRule): FieldRule =>
    FIELD_RULES.find((known) => known === value) ?? fallback;
  const flag = (value: unknown, fallback: boolean): boolean =>
    typeof value === 'boolean' ? value : fallback;
  return {
    phone: rule(document.phone, DEFAULT_CHECKOUT.phone),
    company: rule(document.company, DEFAULT_CHECKOUT.company),
    orderNotes: flag(document.orderNotes, DEFAULT_CHECKOUT.orderNotes),
    marketingOptIn: flag(document.marketingOptIn, DEFAULT_CHECKOUT.marketingOptIn),
    termsRequired: flag(document.termsRequired, DEFAULT_CHECKOUT.termsRequired),
  };
}
