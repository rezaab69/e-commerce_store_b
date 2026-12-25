import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { AbandonedCart } from '../../cart/index.ts';
import { CART, LEFT, LOOK, notificationTestbed, STORE } from '../test-support/testbed.ts';
import { RecoverCheckouts, type RecoveryDependencies } from './recovering.ts';

const CUSTOMER = '0193a9c4-1a2b-7c3d-8e4f-0000000000c9' as Uuid;

function recovering(changes: Partial<AbandonedCart> = {}) {
  const bed = notificationTestbed();
  const state = {
    cart: { ...LEFT, ...changes } as AbandonedCart | null,
    agreed: true,
    ordered: false,
    enabled: true,
    entitled: true,
    discountCode: '',
    offered: 'COMEBACK' as string | null,
  };
  const noted: string[] = [];
  const asked: Parameters<RecoveryDependencies['audience']['invited']>[1][] = [];
  const recover = new RecoverCheckouts({
    ...bed.deps,
    carts: {
      find: () => Promise.resolve(state.cart),
      noteEmail: (_id, status) => {
        noted.push(status);
        return Promise.resolve();
      },
      openingToken: () => Promise.resolve('opening-token'),
    },
    audience: {
      invited: (_storeId, who) => {
        asked.push(who);
        return Promise.resolve(
          state.agreed ? { customerId: CUSTOMER, token: 'preferences' } : null,
        );
      },
    },
    orders: { hasOrderedSince: () => Promise.resolve(state.ordered) },
    discounts: { offered: () => Promise.resolve(state.offered) },
    settings: () => Promise.resolve({ enabled: state.enabled, discountCode: state.discountCode }),
    isEntitled: () => Promise.resolve(state.entitled),
  });
  return { ...bed, state, noted, asked, recover };
}

describe('the email about a checkout that was left (CHK-010)', () => {
  it('is asked for once, however often the event arrives', async () => {
    const { recover, noted, log, requested } = recovering();

    expect(await recover.announce(STORE, CART)).toBe(1);
    expect(await recover.announce(STORE, CART)).toBe(0);
    expect(log.rows).toMatchObject([
      { type: 'abandoned_checkout', toEmail: 'ada@example.com', related: { type: 'cart' } },
    ]);
    expect(requested).toEqual([log.rows[0]?.id]);
    expect(noted).toEqual(['queued']);
  });

  it.each([
    [{ enabled: false }, 'off'],
    [{ entitled: false }, 'off'],
    [{ agreed: false }, 'no_consent'],
    [{ ordered: true }, 'not_needed'],
  ])('is not sent with %j', async (changes, because) => {
    const { recover, state, noted, log } = recovering();
    Object.assign(state, changes);

    expect(await recover.announce(STORE, CART)).toBe(0);
    expect(await recover.prepare(STORE, CART, LOOK)).toBeNull();
    expect(noted).toEqual([because, because]);
    expect(log.rows).toEqual([]);
  });

  it('is not sent about a cart that is gone, empty, or being bought', async () => {
    const { recover, state, noted } = recovering({ isLive: false });
    expect(await recover.announce(STORE, CART)).toBe(0);
    state.cart = { ...LEFT, lines: [] };
    expect(await recover.announce(STORE, CART)).toBe(0);
    expect(noted).toEqual(['not_needed', 'not_needed']);
    state.cart = null;
    expect(await recover.announce(STORE, CART)).toBe(0);
    expect(await recover.prepare(STORE, CART, LOOK)).toBeNull();
    expect(noted).toHaveLength(2);
  });

  it('asks for the consent given with the cart, if any was', async () => {
    const { recover, state, asked } = recovering();
    await recover.announce(STORE, CART);
    state.cart = { ...LEFT, marketingOptIn: false };
    await recover.announce(STORE, CART);

    expect(asked).toEqual([
      { email: 'ada@example.com', agreedAt: LEFT.changedAt },
      { email: 'ada@example.com', agreedAt: null },
    ]);
  });

  it('leads back to the cart, with the discount code while there is one to use', async () => {
    const { recover, state } = recovering();
    const url = /^https:\/\/lamps\.example\.com\/cart\/restore\/cart_[0-9a-z]+\/opening-token/;
    expect(await recover.prepare(STORE, CART, LOOK)).toMatchObject({
      type: 'abandoned_checkout',
      discountCode: null,
      url: expect.stringMatching(new RegExp(`${url.source}$`)) as unknown,
      unsubscribeUrl: 'https://lamps.example.com/email-preferences/preferences',
    });

    state.discountCode = 'comeback';
    expect(await recover.prepare(STORE, CART, LOOK)).toMatchObject({
      discountCode: 'COMEBACK',
      url: expect.stringMatching(new RegExp(String.raw`${url.source}\?code=COMEBACK$`)) as unknown,
    });
    state.offered = null;
    expect(await recover.prepare(STORE, CART, LOOK)).toMatchObject({ discountCode: null });
    // One code per cart: the shopper's own stays.
    state.offered = 'COMEBACK';
    state.cart = { ...LEFT, discountCodes: ['MINE'] };
    expect(await recover.prepare(STORE, CART, LOOK)).toMatchObject({ discountCode: null });
  });
});
