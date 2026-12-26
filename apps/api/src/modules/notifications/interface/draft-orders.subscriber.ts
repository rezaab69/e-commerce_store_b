// `draft_order.sent` (ORD-008): the email with the payment link is logged and queued here.
import { draftOrderSent, type EventEnvelope } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { AnnounceDrafts } from '../application/announcing-drafts.ts';

export class DraftOrdersSubscriber implements EventSubscriber {
  readonly name = 'notifications.draft_orders';
  readonly events = [draftOrderSent];
  readonly #announce: AnnounceDrafts;

  constructor(announce: AnnounceDrafts) {
    this.#announce = announce;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { cartId } = draftOrderSent.data.parse(event.data);
    const cart = decodeTypeId(ID_PREFIXES.cart, cartId);
    const id = decodeTypeId(ID_PREFIXES.event, event.id);
    // The envelope was checked against its contract: a wrong prefix is a defect of the producer.
    if (!cart.ok || !id.ok) throw new UnrecoverableError(`${event.id} names no cart`);
    await this.#announce.execute({ eventId: id.value, cartId: cart.value });
  }
}
