// The email with the payment link of a draft order (ORD-008; P6.7.3), asked for when staff send it: the
// event's unit of work writes it to the log. Sent again, it is another email.
import type { Uuid } from '@sb/core';

import type { DraftInvoices } from '../../checkout/index.ts';
import type { NotificationDependencies } from './ports.ts';

export class AnnounceDrafts {
  readonly #deps: Pick<
    NotificationDependencies,
    'clock' | 'copying' | 'emails' | 'ids' | 'requests'
  >;
  readonly #drafts: Pick<DraftInvoices, 'recipientOf'>;

  constructor(
    deps: Pick<NotificationDependencies, 'clock' | 'copying' | 'emails' | 'ids' | 'requests'>,
    drafts: Pick<DraftInvoices, 'recipientOf'>,
  ) {
    this.#deps = deps;
    this.#drafts = drafts;
  }

  async execute(news: { readonly eventId: Uuid; readonly cartId: Uuid }): Promise<number> {
    const { clock, emails, ids, requests } = this.#deps;
    await this.#deps.copying();
    const toEmail = await this.#drafts.recipientOf(news.cartId);
    if (toEmail === null) return 0;
    const id = ids.next();
    const added = await emails().add(
      {
        id,
        type: 'order_invoice',
        isTest: false,
        toEmail,
        related: { type: 'cart', id: news.cartId },
        detailId: null,
        // One per event, however often it is delivered.
        dedupeKey: `order_invoice:${news.eventId}`,
      },
      clock.now(),
    );
    if (!added) return 0;
    await requests.request(id);
    return 1;
  }
}
