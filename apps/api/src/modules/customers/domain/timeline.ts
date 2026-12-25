// What a customer's timeline tells (CUS-004): what happened, by whom and when. Whatever changes a
// customer compares them before and after, so that every way of changing one writes the same words.
import type { ConsentSource, Consent, CustomerState } from './customer.ts';

export type Happening =
  | { readonly type: 'created' | 'registered' | 'account_disabled' | 'account_enabled' }
  | { readonly type: 'subscribed' | 'unsubscribed'; readonly source: ConsentSource };

/** What happened to a customer's orders, as the orders module tells it. */
export type OrderHappening = 'order_placed' | 'order_cancelled' | 'order_refunded';

export type CustomerEventType = Happening['type'] | OrderHappening | 'comment';

export interface Standing {
  readonly state: CustomerState;
  readonly consent: Consent;
}

function consentHappenings(before: Consent | null, after: Consent): Happening[] {
  if (after.source === null || after.accepted === (before?.accepted ?? false)) return [];
  return [{ type: after.accepted ? 'subscribed' : 'unsubscribed', source: after.source }];
}

function stateHappenings(before: CustomerState | null, after: CustomerState): Happening[] {
  if (before === after) return [];
  if (after === 'disabled') return [{ type: 'account_disabled' }];
  if (before === 'disabled') return [{ type: 'account_enabled' }];
  return after === 'registered' ? [{ type: 'registered' }] : [];
}

/** What to tell of a change, in order; `before` is `null` for a new customer. */
export function happeningsOf(before: Standing | null, after: Standing): readonly Happening[] {
  return [
    ...(before === null ? [{ type: 'created' as const }] : []),
    ...stateHappenings(before?.state ?? null, after.state),
    ...consentHappenings(before?.consent ?? null, after.consent),
  ];
}
