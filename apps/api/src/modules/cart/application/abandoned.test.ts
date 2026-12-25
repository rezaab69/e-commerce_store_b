import type { Uuid } from '@sb/core';
import { manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  type AbandonedCartRecord,
  type AbandonedCartRepository,
  AbandonedCarts,
} from './abandoned.ts';

const NOW = new Date('2026-12-25T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const CART = '0193a9c4-1a2b-7c3d-8e4f-0000000000e1' as Uuid;

const RECORD: AbandonedCartRecord = {
  id: CART,
  email: 'ada@example.com',
  customerName: '',
  marketingOptIn: false,
  currencyCode: 'EUR',
  discountCodes: [],
  isCompleted: false,
  isLive: true,
  lines: [
    { title: 'Mug', variantTitle: '', quantity: 3, unitAmount: 1_050 },
    { title: 'Lamp', variantTitle: 'Blue', quantity: 1, unitAmount: 9_900 },
  ],
  recoveryEmail: null,
  openedAt: null,
  abandonedAt: NOW,
  changedAt: NOW,
};

function abandoned(record: AbandonedCartRecord | null = RECORD, marked: readonly Uuid[] = []) {
  const calls: { mark: Parameters<AbandonedCartRepository['mark']>[]; tokens: string[] } = {
    mark: [],
    tokens: [],
  };
  const events: Uuid[] = [];
  const carts = new AbandonedCarts({
    clock: manualClock(NOW),
    abandoned: () => ({
      mark: (...asked) => {
        calls.mark.push(asked);
        return Promise.resolve(marked);
      },
      find: () => Promise.resolve(record),
      list: () => Promise.resolve(record === null ? [] : [record]),
      setRecoveryEmail: () => Promise.resolve(),
      setRecoveryToken: (_id, hash) => {
        calls.tokens.push(hash);
        return Promise.resolve();
      },
    }),
    events: {
      checkoutAbandoned: (id) => {
        events.push(id);
        return Promise.resolve();
      },
    },
    tokens: { hash: (token) => `hash of ${token}` },
    recoveryToken: (id) => `token of ${id}`,
    lifetimeDays: 30,
  });
  return { carts, calls, events };
}

describe('abandoned checkouts (CHK-010)', () => {
  it('were last visited between a week and the store’s hours ago, and are told once each', async () => {
    const { carts, calls, events } = abandoned(RECORD, [CART]);

    expect(await carts.detect(10)).toBe(1);
    const visited = (expiry: Date | undefined) =>
      (NOW.getTime() - ((expiry?.getTime() ?? 0) - 30 * 24 * HOUR)) / HOUR;
    const [[expiry] = []] = calls.mark;
    expect([visited(expiry?.after), visited(expiry?.until)]).toEqual([7 * 24, 10]);
    expect(events).toEqual([CART]);
  });

  it('are worth what their lines were when their shopper last saw them', async () => {
    expect(await abandoned().carts.find(CART)).toMatchObject({
      status: 'open',
      value: { amount: 13_050, currency: 'EUR' },
      lines: [{ total: { amount: 3_150 } }, { total: { amount: 9_900 } }],
    });
    expect(await abandoned(null).carts.find(CART)).toBeNull();
  });

  it('were recovered when they were bought after the link was followed', async () => {
    const statusOf = async (changes: Partial<AbandonedCartRecord>) =>
      (await abandoned({ ...RECORD, ...changes }).carts.find(CART))?.status;

    expect(await statusOf({ openedAt: NOW })).toBe('open');
    expect(await statusOf({ openedAt: NOW, isCompleted: true })).toBe('recovered');
    expect(await statusOf({ isCompleted: true })).toBe('completed');
  });

  it('have a link whose token is the same each time, and of which the cart keeps the hash', async () => {
    const { carts, calls } = abandoned();
    const token = await carts.openingToken(CART);

    expect(token).toBe(`token of ${CART}`);
    expect(await carts.openingToken(CART)).toBe(token);
    expect(calls.tokens).toEqual([`hash of ${token}`, `hash of ${token}`]);
  });
});
