import { ok, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { ReviewableItem } from '../../reviews/index.ts';
import { noticeOf, notificationTestbed, ORDER, STORE } from '../test-support/testbed.ts';
import { InviteReviews } from './inviting-reviews.ts';

const CUSTOMER = '0193a9c4-1a2b-7c3d-8e4f-0000000000c1' as Uuid;
const PRODUCT = '0193a9c4-1a2b-7c3d-8e4f-0000000000d1' as Uuid;

function inviting() {
  const { deps, log, requested, store } = notificationTestbed();
  const state = { agreed: true, on: true, written: false };
  store.notice = noticeOf();
  const invite = new InviteReviews({
    ...deps,
    orders: { find: () => Promise.resolve(store.notice) },
    reviews: {
      itemsOf: () => {
        // Verified boundary of the test: whether there is a review is all that is read of it.
        const review = state.written ? ({ rating: 5 } as ReviewableItem['review']) : null;
        return Promise.resolve(ok([{ productId: PRODUCT, title: 'Lamp', image: null, review }]));
      },
    },
    audience: {
      member: () =>
        Promise.resolve(state.agreed ? { customerId: CUSTOMER, token: 'preferences' } : null),
    },
    isOn: () => Promise.resolve(state.on),
  });
  const look = async () => {
    const found = await deps.stores.look(STORE);
    if (found === null) throw new Error('the store has a look');
    return found;
  };
  return { invite, log, requested, state, look };
}

describe('asking a shopper for reviews (CAT-011)', () => {
  it('is one email to whoever agreed, with the page to write on', async () => {
    const { invite, log, requested, look } = inviting();
    expect(await invite.announce(STORE, ORDER)).toBe(1);
    expect(await invite.announce(STORE, ORDER)).toBe(0);
    expect(log.rows).toMatchObject([{ type: 'review_request', toEmail: 'ada@example.com' }]);
    expect(requested).toHaveLength(1);
    const prepared = await invite.prepare(STORE, ORDER, await look());
    expect(prepared?.invitation).toMatchObject({ products: ['Lamp'], orderName: '#1001' });
    expect(prepared?.invitation.url).toMatch(/\/orders\/[^/]+\/reviews$/);
    expect(prepared?.invitation.unsubscribeUrl).toMatch(/\/email-preferences\/preferences$/);
  });

  it.each([{ agreed: false }, { on: false }, { written: true }])(
    'is not sent when there is nobody, or nothing, to ask: %j',
    async (changes) => {
      const { invite, log, state, look } = inviting();
      Object.assign(state, changes);
      expect(await invite.announce(STORE, ORDER)).toBe(0);
      expect(log.rows).toEqual([]);
      expect(await invite.prepare(STORE, ORDER, await look())).toBeNull();
    },
  );
});
