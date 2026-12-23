// What the checkout adds to a cart (commerce flows §4): the addresses, and how they are checked.
import type { FieldIssue, Uuid } from '@sb/core';
import { addressIssues, normalizeAddress, type PostalAddress } from '@sb/core/addresses';

export interface CheckoutAddress extends PostalAddress {
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string;
}

/** The address as it is kept, or what is wrong with it for its country, under `path`. */
export function checkedAddress(
  address: CheckoutAddress,
  path: string,
): { readonly address: CheckoutAddress; readonly issues: readonly FieldIssue[] } {
  const issues = addressIssues(address).map((issue) => ({
    ...issue,
    path: `${path}.${issue.path}`,
  }));
  // An unknown country has no format to normalize to.
  return { address: issues.length > 0 ? address : normalizeAddress(address), issues };
}

/**
 * What a cart keeps while it is being paid for: the checkout's own document, of which the cart
 * knows only the payment it waits for.
 */
export interface CheckoutSnapshot {
  readonly paymentSessionId: Uuid;
}
