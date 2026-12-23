// The three statuses of an order and what staff may do with them (commerce flows §7, §8). Every
// change of a status that staff ask for goes through `transition`: what it does not allow is refused.
// What sending and refunding make of an order is in `after-sale.ts`.

type OrderStatus = 'open' | 'archived' | 'cancelled';

type FinancialStatus =
  'pending' | 'authorized' | 'paid' | 'partially_refunded' | 'refunded' | 'voided';

type FulfillmentStatus = 'unfulfilled' | 'partially_fulfilled' | 'fulfilled' | 'not_required';

export interface OrderState {
  readonly status: OrderStatus;
  readonly financialStatus: FinancialStatus;
  readonly fulfillmentStatus: FulfillmentStatus;
}

export const ORDER_ACTIONS = ['cancel', 'archive', 'unarchive', 'mark_paid'] as const;

export type OrderAction = (typeof ORDER_ACTIONS)[number];

/** The order after `action`, or `null` when it is not allowed now. */
export function transition(state: OrderState, action: OrderAction): OrderState | null {
  const { status, financialStatus, fulfillmentStatus } = state;
  switch (action) {
    case 'cancel':
      // What was sent cannot be called back. An authorization is held at the provider, who would
      // have to be asked to void it; the checkout takes the money at once, so none is left so.
      if (status !== 'open' || fulfillmentStatus === 'fulfilled') return null;
      if (financialStatus === 'authorized') return null;
      return {
        ...state,
        status: 'cancelled',
        // Money that was received stays recorded until it is given back.
        financialStatus: financialStatus === 'pending' ? 'voided' : financialStatus,
      };
    case 'archive':
      return status === 'open' ? { ...state, status: 'archived' } : null;
    case 'unarchive':
      return status === 'archived' ? { ...state, status: 'open' } : null;
    case 'mark_paid':
      return status !== 'cancelled' && financialStatus === 'pending'
        ? { ...state, financialStatus: 'paid' }
        : null;
  }
}

export function actionsOf(state: OrderState): readonly OrderAction[] {
  return ORDER_ACTIONS.filter((action) => transition(state, action) !== null);
}
