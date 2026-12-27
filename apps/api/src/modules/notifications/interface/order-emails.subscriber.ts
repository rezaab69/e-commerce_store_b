// The events of an order that somebody is emailed about (P4.10.1; commerce flows §13). The emails
// are logged and queued here and sent by the worker's own jobs, so a mail server that is away
// neither holds the event nor touches the order.
import {
  captureDue,
  type EventEnvelope,
  fulfillmentUpdated,
  orderCancelled,
  orderFulfilled,
  orderPlaced,
  orderRefunded,
} from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, type IdPrefix, type Uuid } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { OrderNotices } from '../../orders/index.ts';
import type { AnnounceOrders, OrderHappening } from '../application/announcing.ts';

function uuidOf(prefix: IdPrefix, id: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  // The envelope was checked against its contract: a wrong prefix is a defect of the producer.
  if (!decoded.ok) throw new UnrecoverableError(`${id} is no ${prefix} identifier`);
  return decoded.value;
}

/** What happened, to which order, and the shipment or refund it is about. */
function newsOf(event: EventEnvelope): {
  readonly what: OrderHappening;
  readonly orderId: string;
  readonly detailId: Uuid | null;
} {
  switch (event.type) {
    case orderPlaced.type:
      return {
        what: 'placed',
        orderId: orderPlaced.data.parse(event.data).orderId,
        detailId: null,
      };
    case captureDue.type:
      return {
        what: 'capture_due',
        orderId: captureDue.data.parse(event.data).orderId,
        detailId: null,
      };
    case orderCancelled.type:
      return {
        what: 'cancelled',
        orderId: orderCancelled.data.parse(event.data).orderId,
        detailId: null,
      };
    case orderFulfilled.type:
    case fulfillmentUpdated.type: {
      const data = orderFulfilled.data.parse(event.data);
      return {
        what: event.type === orderFulfilled.type ? 'fulfilled' : 'tracking_changed',
        orderId: data.orderId,
        detailId: uuidOf(ID_PREFIXES.fulfillment, data.fulfillmentId),
      };
    }
    default: {
      const data = orderRefunded.data.parse(event.data);
      return {
        what: 'refunded',
        orderId: data.orderId,
        detailId: uuidOf(ID_PREFIXES.refund, data.refundId),
      };
    }
  }
}

export class OrderEmailsSubscriber implements EventSubscriber {
  readonly name = 'notifications.order_emails';
  readonly events = [
    orderPlaced,
    orderCancelled,
    orderFulfilled,
    fulfillmentUpdated,
    orderRefunded,
    captureDue,
  ];
  readonly #announce: AnnounceOrders;
  readonly #orders: Pick<OrderNotices, 'find'>;
  readonly #units: Pick<UnitOfWork, 'context'>;
  readonly #copying: () => Promise<void>;

  constructor(
    announce: AnnounceOrders,
    orders: Pick<OrderNotices, 'find'>,
    units: Pick<UnitOfWork, 'context'>,
    copying: () => Promise<void>,
  ) {
    this.#announce = announce;
    this.#orders = orders;
    this.#units = units;
    this.#copying = copying;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { orderId, ...news } = newsOf(event);
    const id = uuidOf(ID_PREFIXES.order, orderId);
    await this.#copying();
    const notice = await this.#orders.find(id);
    if (notice === null) return;
    await this.#announce.execute(this.#units.context.storeId, {
      ...news,
      eventId: uuidOf(ID_PREFIXES.event, event.id),
      orderId: id,
      shopperEmail: notice.order.email,
      isPickup: notice.order.shipping?.method === 'pickup',
    });
  }
}
