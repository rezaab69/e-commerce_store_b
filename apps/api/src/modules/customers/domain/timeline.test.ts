import { CUSTOMER_EVENT_TYPES } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { NEVER_ASKED } from './customer.ts';
import { type CustomerEventType, happeningsOf } from './timeline.ts';

const NOW = new Date('2026-12-25T10:00:00.000Z');
const guest = { state: 'guest', consent: NEVER_ASKED } as const;
const agreed = { accepted: true, changedAt: NOW, source: 'checkout' } as const;
const withdrawn = { accepted: false, changedAt: NOW, source: 'email_link' } as const;

describe('a customer’s timeline (CUS-004)', () => {
  it('begins with the customer, and says how they came', () => {
    expect(happeningsOf(null, guest)).toEqual([{ type: 'created' }]);
    expect(happeningsOf(null, { state: 'registered', consent: agreed })).toEqual([
      { type: 'created' },
      { type: 'registered' },
      { type: 'subscribed', source: 'checkout' },
    ]);
  });

  it('tells when consent is given and withdrawn, and where', () => {
    expect(happeningsOf(guest, { ...guest, consent: agreed })).toEqual([
      { type: 'subscribed', source: 'checkout' },
    ]);
    expect(happeningsOf({ ...guest, consent: agreed }, { ...guest, consent: withdrawn })).toEqual([
      { type: 'unsubscribed', source: 'email_link' },
    ]);
  });

  it('tells when the account is turned off and on', () => {
    expect(happeningsOf(guest, { ...guest, state: 'disabled' })).toEqual([
      { type: 'account_disabled' },
    ]);
    expect(happeningsOf({ ...guest, state: 'disabled' }, guest)).toEqual([
      { type: 'account_enabled' },
    ]);
  });

  it('says nothing of a change it has no words for', () => {
    expect(happeningsOf(guest, guest)).toEqual([]);
    expect(happeningsOf({ ...guest, consent: agreed }, { ...guest, consent: agreed })).toEqual([]);
  });

  it('knows the same entries as the contract', () => {
    const types: Record<CustomerEventType, true> = {
      created: true,
      registered: true,
      subscribed: true,
      unsubscribed: true,
      account_disabled: true,
      account_enabled: true,
      order_placed: true,
      order_cancelled: true,
      order_refunded: true,
      comment: true,
    };
    expect(Object.keys(types).toSorted()).toEqual(CUSTOMER_EVENT_TYPES.toSorted());
  });
});
