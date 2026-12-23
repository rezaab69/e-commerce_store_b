import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { actionsOf, ORDER_ACTIONS, type OrderState, transition } from './status.ts';

const PLACED: OrderState = {
  status: 'open',
  financialStatus: 'pending',
  fulfillmentStatus: 'unfulfilled',
};
const state = (change: Partial<OrderState> = {}): OrderState => ({ ...PLACED, ...change });

const anyState = fc.record<OrderState>({
  status: fc.constantFrom('open', 'archived', 'cancelled'),
  financialStatus: fc.constantFrom(
    'pending',
    'authorized',
    'paid',
    'partially_refunded',
    'refunded',
    'voided',
  ),
  fulfillmentStatus: fc.constantFrom(
    'unfulfilled',
    'partially_fulfilled',
    'fulfilled',
    'not_required',
  ),
});

describe('the statuses of an order (P4.8.3; commerce flows §7)', () => {
  it('a cancelled order that was never paid is voided', () => {
    expect(transition(state(), 'cancel')).toEqual(
      state({ status: 'cancelled', financialStatus: 'voided' }),
    );
  });

  it('a cancelled order that was paid still says so', () => {
    expect(transition(state({ financialStatus: 'paid' }), 'cancel')).toEqual(
      state({ status: 'cancelled', financialStatus: 'paid' }),
    );
  });

  it.each<[string, Partial<OrderState>]>([
    ['wholly fulfilled', { fulfillmentStatus: 'fulfilled' }],
    ['archived', { status: 'archived' }],
    ['cancelled already', { status: 'cancelled' }],
    ['with money held at the provider', { financialStatus: 'authorized' }],
  ])('an order is not cancelled while %s', (_name, change) => {
    expect(transition(state(change), 'cancel')).toBeNull();
  });

  it('an order partly on its way can still be cancelled, and so can one without delivery', () => {
    expect(
      transition(state({ fulfillmentStatus: 'partially_fulfilled' }), 'cancel'),
    ).not.toBeNull();
    expect(transition(state({ fulfillmentStatus: 'not_required' }), 'cancel')).not.toBeNull();
  });

  it('archives and opens again', () => {
    const archived = transition(state(), 'archive');
    expect(archived).toEqual(state({ status: 'archived' }));
    expect(transition(archived ?? PLACED, 'unarchive')).toEqual(PLACED);
    expect(transition(state(), 'unarchive')).toBeNull();
  });

  it('is marked as paid only while it waits for its payment', () => {
    expect(transition(state(), 'mark_paid')).toEqual(state({ financialStatus: 'paid' }));
    expect(transition(state({ financialStatus: 'paid' }), 'mark_paid')).toBeNull();
    expect(transition(state({ status: 'cancelled' }), 'mark_paid')).toBeNull();
  });

  it('offers exactly what it allows, and nothing brings a cancelled order back', () => {
    fc.assert(
      fc.property(anyState, (from) => {
        const offered = actionsOf(from);
        for (const action of ORDER_ACTIONS) {
          expect(offered.includes(action)).toBe(transition(from, action) !== null);
        }
        if (from.status === 'cancelled') expect(offered).toEqual([]);
      }),
    );
  });
});
