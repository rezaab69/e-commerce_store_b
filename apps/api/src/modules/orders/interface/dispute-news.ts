// A provider's word of a dispute, on the timeline of the order whose payment it is (PAY-010).
import { type EventEnvelope, paymentDisputed } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, invariant, isCurrencyCode, money } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { DisputeOrders } from '../application/disputing.ts';

export class DisputeNewsSubscriber implements EventSubscriber {
  readonly name = 'orders.tell_of_dispute';
  readonly events = [paymentDisputed];
  readonly #orders: Pick<DisputeOrders, 'tell'>;

  constructor(orders: Pick<DisputeOrders, 'tell'>) {
    this.#orders = orders;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { orderId, isNew, status, amount } = paymentDisputed.data.parse(event.data);
    // No order has the payment yet: its page shows the dispute once one does.
    if (orderId === null) return;
    const id = decodeTypeId(ID_PREFIXES.order, orderId);
    // The envelope was checked against its contract: a wrong prefix is a defect of the producer.
    if (!id.ok) throw new UnrecoverableError(`${orderId} is not an order`);
    invariant(isCurrencyCode(amount.currency), 'A payment is in a currency the platform knows');
    await this.#orders.tell(id.value, {
      isNew,
      status,
      amount: money(amount.amount, amount.currency),
    });
  }
}
