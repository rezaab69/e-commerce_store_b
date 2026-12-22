// The rules of customers (data model §5; CUS-001, CUS-003, IDN-013). A store has one customer per
// email: whoever turns up with an email the store knows is that customer. A guest becomes
// registered by signing in. Consent to marketing is recorded with its time and source each time it
// changes, and at no other time, so that the record says when the customer decided.
import type { Uuid } from '@sb/core';

export type CustomerState = 'guest' | 'registered' | 'disabled' | 'erased';

export type ConsentSource = 'checkout' | 'account' | 'newsletter' | 'admin' | 'import';

export interface Consent {
  readonly accepted: boolean;
  /** Both null while the customer was never asked. */
  readonly changedAt: Date | null;
  readonly source: ConsentSource | null;
}

export const NEVER_ASKED: Consent = Object.freeze({
  accepted: false,
  changedAt: null,
  source: null,
});

/** The consent once the customer, or staff for them, answers `accepted`. */
export function answerConsent(
  current: Consent,
  accepted: boolean,
  source: ConsentSource,
  now: Date,
): Consent {
  return current.accepted === accepted ? current : { accepted, changedAt: now, source };
}

/** An email as it is kept and compared: without the spaces around it, in lower case. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** The state after signing in; `null` when this customer may not. */
export function signedInState(state: CustomerState): CustomerState | null {
  return state === 'guest' || state === 'registered' ? 'registered' : null;
}

/**
 * The state once staff enable or disable the account. An enabled customer is a guest again until
 * the next sign-in, which registers them.
 */
export function stateWhenDisabled(state: CustomerState, disabled: boolean): CustomerState {
  if (disabled) return 'disabled';
  return state === 'disabled' ? 'guest' : state;
}

/** As the contract's `CUSTOMER_ADDRESSES_MAX`; a test compares them. */
export const ADDRESSES_MAX = 20;

export interface AddressPlace {
  readonly id: Uuid;
  readonly isDefault: boolean;
  readonly createdAt: Date;
}

/** The first address is the default; a later one only when it asks to be. */
export function becomesDefault(existing: readonly AddressPlace[], asked: boolean): boolean {
  return asked || !existing.some(({ isDefault }) => isDefault);
}

/** The address that is the default once `removed` is gone: `null` when it stays as it is. */
export function defaultAfterRemoval(
  addresses: readonly AddressPlace[],
  removed: Uuid,
): Uuid | null {
  const left = addresses.filter(({ id }) => id !== removed);
  if (left.some(({ isDefault }) => isDefault)) return null;
  const [oldest] = left.toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return oldest?.id ?? null;
}
