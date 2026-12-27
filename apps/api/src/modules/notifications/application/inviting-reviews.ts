// The email that asks a shopper what they think of what they received (CAT-011; P6.8.2). It is
// marketing: only a customer who agreed to that gets it, asked when the order is due and again as
// the email is sent, and it says how to get no more. Whoever wrote about everything is not asked.
import type { Uuid } from '@sb/core';

import type { MarketingAudience } from '../../customers/index.ts';
import type { OrderNotice } from '../../orders/index.ts';
import type { Reviews } from '../../reviews/index.ts';
import type { StoreLook } from '../domain/notification.ts';
import type { Notification } from './notification.ts';
import type { NotificationDependencies } from './ports.ts';

export interface ReviewInvitationDependencies extends Pick<
  NotificationDependencies,
  'clock' | 'copying' | 'emails' | 'ids' | 'requests'
> {
  readonly orders: { find(orderId: Uuid): Promise<OrderNotice | null> };
  readonly reviews: Pick<Reviews, 'itemsOf'>;
  readonly audience: Pick<MarketingAudience, 'member'>;
  /** Whether the store asks at all. */
  readonly isOn: () => Promise<boolean>;
}

type ReviewInvitation = Extract<Notification, { readonly type: 'review_request' }>;

export class InviteReviews {
  readonly #deps: ReviewInvitationDependencies;

  constructor(deps: ReviewInvitationDependencies) {
    this.#deps = deps;
  }

  /** Whom to ask about what; `null` for nobody, or nothing. */
  async #decide(storeId: Uuid, orderId: Uuid) {
    if (!(await this.#deps.isOn())) return null;
    const notice = await this.#deps.orders.find(orderId);
    if (notice === null || notice.order.email === '') return null;
    const member = await this.#deps.audience.member(storeId, notice.order.email);
    if (member === null) return null;
    const items = await this.#deps.reviews.itemsOf(notice.statusToken);
    if (!items.ok) return null;
    const products = items.value.filter(({ review }) => review === null).map(({ title }) => title);
    return products.length === 0 ? null : { notice, products, token: member.token };
  }

  /** From `review.requested`, in the event's unit of work; how many emails were asked for. */
  async announce(storeId: Uuid, orderId: Uuid): Promise<number> {
    const { clock, emails, ids, requests } = this.#deps;
    await this.#deps.copying();
    const decision = await this.#decide(storeId, orderId);
    if (decision === null) return 0;
    const id = ids.next();
    const added = await emails().add(
      {
        id,
        type: 'review_request',
        isTest: false,
        toEmail: decision.notice.order.email,
        related: { type: 'order', id: orderId },
        detailId: null,
        dedupeKey: `review_request:${orderId}`,
      },
      clock.now(),
    );
    if (!added) return 0;
    await requests.request(id);
    return 1;
  }

  /** What the email says as it is sent; `null` when it is no longer to be. */
  async prepare(
    storeId: Uuid,
    orderId: Uuid,
    look: StoreLook,
  ): Promise<{ readonly invitation: ReviewInvitation; readonly locale: string } | null> {
    const decision = await this.#decide(storeId, orderId);
    if (decision === null) return null;
    const { notice, products, token } = decision;
    const { firstName, lastName } = notice.order.shippingAddress ??
      notice.order.billingAddress ?? { firstName: '', lastName: '' };
    return {
      locale: notice.locale,
      invitation: {
        type: 'review_request',
        orderName: notice.order.name,
        customerName: `${firstName} ${lastName}`.trim(),
        products,
        url: `${look.url}/orders/${notice.statusToken}/reviews`,
        unsubscribeUrl: `${look.url}/email-preferences/${token}`,
      },
    };
  }
}
