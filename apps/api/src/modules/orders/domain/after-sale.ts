// What was sent of an order, what was given back, and what that makes of its statuses (commerce
// flows §7, §8). Units of a line are of three kinds: sent, removed (refunded before they were sent,
// so they never will be), and unsent.
import { actionsOf, type OrderAction, type OrderState } from './status.ts';

export interface LineUnits {
  readonly quantity: number;
  readonly requiresShipping: boolean;
  readonly fulfilled: number;
  /** Removed ones and those that came back. */
  readonly refunded: number;
  readonly removed: number;
}

interface AfterSale {
  readonly order: OrderState;
  readonly lines: readonly LineUnits[];
  readonly refunds: readonly { readonly status: 'pending' | 'succeeded' | 'failed' }[];
  /** What was asked of a held payment, until its provider has answered. */
  readonly paymentAction: 'capture' | 'void' | null;
}

export type AfterSaleAction = OrderAction | 'fulfill' | 'refund';

const unsentOf = ({ quantity, fulfilled, removed }: LineUnits): number =>
  quantity - fulfilled - removed;

/** Units still to be sent. */
export function fulfillableOf(line: LineUnits): number {
  return line.requiresShipping ? unsentOf(line) : 0;
}

/** The lines decide it: what needs no shipping, and what is removed, waits for nothing. */
export function fulfillmentStatusOf(lines: readonly LineUnits[]): OrderState['fulfillmentStatus'] {
  const isWaiting = lines.some((line) => fulfillableOf(line) > 0);
  const isSent = lines.some(({ fulfilled }) => fulfilled > 0);
  if (isWaiting) return isSent ? 'partially_fulfilled' : 'unfulfilled';
  return isSent ? 'fulfilled' : 'not_required';
}

/** Units that were not sent are given up first: whoever sent something back got it before. */
export function refundedUnits(
  line: LineUnits,
  quantity: number,
): { readonly removed: number; readonly returned: number } {
  const removed = Math.min(quantity, unsentOf(line));
  return { removed, returned: quantity - removed };
}

const isRefundPending = ({ refunds }: Pick<AfterSale, 'refunds'>): boolean =>
  refunds.some(({ status }) => status === 'pending');

export const canFulfill = ({ order, lines }: Pick<AfterSale, 'order' | 'lines'>): boolean =>
  order.status === 'open' && lines.some((line) => fulfillableOf(line) > 0);

/** Also of a cancelled order: its money was the shopper's. */
export const canRefund = (
  { financialStatus }: OrderState,
  { captured, refunded }: { readonly captured: number; readonly refunded: number },
): boolean =>
  (financialStatus === 'paid' || financialStatus === 'partially_refunded') && refunded < captured;

/** Everything staff can do with the order now; a refund that is not decided yet comes first. */
export function afterSaleActionsOf(
  whole: AfterSale,
  money: { readonly captured: number; readonly refunded: number },
): readonly AfterSaleAction[] {
  const isPending = isRefundPending(whole);
  return [
    ...actionsOf(whole.order).filter(
      (action) => whole.paymentAction === null || (action !== 'capture' && action !== 'void'),
    ),
    ...(!isPending && canFulfill(whole) ? (['fulfill'] as const) : []),
    ...(!isPending && canRefund(whole.order, money) ? (['refund'] as const) : []),
  ];
}
