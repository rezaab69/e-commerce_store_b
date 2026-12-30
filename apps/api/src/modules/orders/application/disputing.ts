// Disputes of an order's payment (PAY-010; P8.7.4). A provider that reports them does so through the
// payments module; the banks of the others write to the merchant, whose staff record it here. No
// money moves by a dispute: what is given back is a refund, and what a bank takes is between them.
import { DISPUTES_MAX } from '@sb/contracts';
import {
  type AppError,
  appError,
  type CurrencyCode,
  err,
  money,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type { PaymentDispute } from '../../payments/index.ts';
import { ORDER_NOT_FOUND, OrderChanges, type OrderView } from './changes.ts';
import type { ManagingDependencies, OrderActor } from './ports.ts';

const NOT_PAID = appError('conflict', 'Nothing was paid for this order.', {
  meta: { reason: 'not_paid' },
});
const TOO_MANY = appError('conflict', 'This order has too many disputes.', {
  meta: { reason: 'dispute_limit' },
});
const OF_PROVIDER = appError('conflict', 'The payment provider says how this dispute goes on.', {
  meta: { reason: 'provider_dispute' },
});
const TOO_MUCH = validationError([
  { path: 'amount', code: 'too_big', message: 'No more than what was paid.' },
]);

export class DisputeOrders {
  readonly #deps: ManagingDependencies;
  readonly #changes: OrderChanges;

  constructor(deps: ManagingDependencies) {
    this.#deps = deps;
    this.#changes = new OrderChanges(deps);
  }

  async record(
    id: Uuid,
    dispute: Pick<PaymentDispute, 'reason' | 'respondBy' | 'status'> & { readonly amount: number },
    actor: OrderActor,
  ): Promise<Result<OrderView, AppError>> {
    const found = await this.#deps.orders().find(id, { lock: true });
    if (found === null) return err(ORDER_NOT_FOUND);
    // Verified boundary: an order is written in its store's currency, which the platform knows.
    const currency = found.order.currencyCode as CurrencyCode;
    const { captured } = await this.#deps.payments.standing(id, currency);
    if (captured.amount === 0) return err(NOT_PAID);
    if (dispute.amount > captured.amount) return err(TOO_MUCH);
    if ((await this.#deps.payments.signals(id)).disputes.length >= DISPUTES_MAX) {
      return err(TOO_MANY);
    }
    const recorded = await this.#deps.payments.recordDispute(
      id,
      found.order.payment?.provider ?? 'manual',
      { ...dispute, amount: money(dispute.amount, currency) },
    );
    return ok(await this.#told(found, recorded, 'dispute_opened', actor));
  }

  async change(
    id: Uuid,
    disputeId: Uuid,
    changes: {
      readonly status?: PaymentDispute['status'] | undefined;
      readonly respondBy?: Date | null | undefined;
    },
    actor: OrderActor,
  ): Promise<Result<OrderView, AppError>> {
    const found = await this.#deps.orders().find(id, { lock: true });
    if (found === null) return err(ORDER_NOT_FOUND);
    const { disputes } = await this.#deps.payments.signals(id);
    const dispute = disputes.find((each) => each.id === disputeId);
    if (dispute === undefined) return err(notFoundError('Dispute'));
    if (dispute.providerRef !== null) return err(OF_PROVIDER);
    const changed = await this.#deps.payments.changeDispute(dispute, {
      status: changes.status ?? dispute.status,
      respondBy: changes.respondBy === undefined ? dispute.respondBy : changes.respondBy,
    });
    return ok(await this.#told(found, changed, 'dispute_changed', actor));
  }

  /** What a provider reported, on the timeline of the order. */
  async tell(
    id: Uuid,
    { isNew, ...dispute }: Pick<PaymentDispute, 'amount' | 'status'> & { readonly isNew: boolean },
  ): Promise<void> {
    const found = await this.#deps.orders().find(id, { lock: true });
    if (found === null) return;
    const type = isNew ? 'dispute_opened' : 'dispute_changed';
    await this.#told(found, dispute, type, { type: 'system', id: null });
  }

  async #told(
    found: Parameters<OrderChanges['change']>[0],
    { amount, status }: Pick<PaymentDispute, 'amount' | 'status'>,
    type: 'dispute_opened' | 'dispute_changed',
    actor: OrderActor,
  ): Promise<OrderView> {
    const changed = await this.#changes.change(found, {}, actor, {
      type,
      data: {
        disputeStatus: status,
        amount: { amount: amount.amount, currency: amount.currency },
      },
    });
    await this.#changes.announce('updated', changed.order, actor);
    return this.#changes.view(changed);
  }
}
