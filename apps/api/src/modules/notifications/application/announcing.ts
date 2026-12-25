// From an event of an order to the emails about it (P4.10.1, P4.10.3; commerce flows §13), in the
// event's own unit of work: each email is written into the log and handed to the worker, which
// sends it by itself. The key of the log names the event and the recipient, so an event handled
// again adds nothing.
import type { Uuid } from '@sb/core';

import type { NotificationType } from '../domain/notification.ts';
import type { NotificationDependencies } from './ports.ts';

export type OrderHappening = 'placed' | 'cancelled' | 'fulfilled' | 'tracking_changed' | 'refunded';

const FOR_THE_SHOPPER: Readonly<Record<OrderHappening, NotificationType>> = Object.freeze({
  placed: 'order_confirmation',
  cancelled: 'order_cancelled',
  fulfilled: 'shipping_confirmation',
  tracking_changed: 'shipping_update',
  refunded: 'order_refunded',
});

export interface OrderNews {
  readonly eventId: Uuid;
  readonly what: OrderHappening;
  readonly orderId: Uuid;
  /** The shipment or the refund. */
  readonly detailId: Uuid | null;
  readonly shopperEmail: string;
}

export class AnnounceOrders {
  readonly #deps: NotificationDependencies;

  constructor(deps: NotificationDependencies) {
    this.#deps = deps;
  }

  /** How many emails were asked for. */
  async execute(storeId: Uuid, news: OrderNews): Promise<number> {
    const { what, shopperEmail } = news;
    const shopper = await this.#ask(news, FOR_THE_SHOPPER[what], shopperEmail, 'shopper');
    if (what !== 'placed') return shopper;
    let asked = shopper;
    for (const { userId, email } of await this.#toldOfOrders(storeId)) {
      asked += await this.#ask(news, 'staff_new_order', email, userId);
    }
    return asked;
  }

  /** Staff who may see orders and want to be told of new ones: owners unless they said no. */
  async #toldOfOrders(storeId: Uuid) {
    const chosen = await this.#deps.preferences().newOrder();
    const staff = await this.#deps.stores.staff(storeId);
    return staff.filter(({ userId, owner }) => chosen.get(userId) ?? owner);
  }

  async #ask(
    { eventId, orderId, detailId }: OrderNews,
    type: NotificationType,
    toEmail: string,
    recipient: string,
  ): Promise<number> {
    const id = this.#deps.ids.next();
    const added = await this.#deps.emails().add(
      {
        id,
        type,
        isTest: false,
        toEmail,
        related: { type: 'order', id: orderId },
        detailId,
        dedupeKey: `${eventId}:${type}:${recipient}`,
      },
      this.#deps.clock.now(),
    );
    if (!added) return 0;
    await this.#deps.requests.request(id);
    return 1;
  }
}

/** A message of the contact form (CNT-006): one email to the store. */
export class AnnounceContact {
  readonly #deps: Pick<
    NotificationDependencies,
    'clock' | 'emails' | 'ids' | 'requests' | 'stores'
  >;

  constructor(deps: NotificationDependencies) {
    this.#deps = deps;
  }

  /** To the store's contact address, or its owners when it has none; how many were asked for. */
  async execute(storeId: Uuid, messageId: Uuid): Promise<number> {
    const { contactEmail } = await this.#deps.stores.sender();
    const recipients =
      contactEmail === ''
        ? (await this.#deps.stores.staff(storeId)).filter(({ owner }) => owner)
        : [{ userId: 'contact', email: contactEmail }];
    let asked = 0;
    for (const { userId, email } of recipients) {
      const id = this.#deps.ids.next();
      const added = await this.#deps.emails().add(
        {
          id,
          type: 'staff_contact_message',
          isTest: false,
          toEmail: email,
          related: { type: 'form_submission', id: messageId },
          detailId: null,
          dedupeKey: `form_submission:${messageId}:${userId}`,
        },
        this.#deps.clock.now(),
      );
      if (!added) continue;
      await this.#deps.requests.request(id);
      asked += 1;
    }
    return asked;
  }
}
