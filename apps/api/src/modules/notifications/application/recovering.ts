// The email that brings a shopper back to the checkout they left (CHK-010; P6.3.2; commerce flows
// §3.1). It is marketing: only a shopper who agreed to that gets it, asked when the checkout is found
// abandoned and again as the email is sent, and it says how to get no more. Whether the store sends
// any, after how long, and with which discount code is in its checkout settings.
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

import type { AbandonedCart, AbandonedCarts } from '../../cart/index.ts';
import type { MarketingAudience } from '../../customers/index.ts';
import type { DiscountRedemptions } from '../../discounts/index.ts';
import type { OrderLookups } from '../../orders/index.ts';
import type { StoreLook } from '../domain/notification.ts';
import type { Notification } from './notification.ts';
import type { NotificationDependencies } from './ports.ts';

export interface RecoveryDependencies extends Pick<
  NotificationDependencies,
  'clock' | 'copying' | 'emails' | 'ids' | 'requests'
> {
  readonly carts: Pick<AbandonedCarts, 'find' | 'noteEmail' | 'openingToken'>;
  readonly audience: Pick<MarketingAudience, 'invited'>;
  readonly orders: Pick<OrderLookups, 'hasOrderedSince'>;
  readonly discounts: Pick<DiscountRedemptions, 'offered'>;
  /** Of the checkout settings. */
  readonly settings: () => Promise<{ readonly enabled: boolean; readonly discountCode: string }>;
  /** Whether the store's plan has it (`checkout.abandoned_recovery`). */
  readonly isEntitled: (storeId: Uuid) => Promise<boolean>;
}

type Decision =
  | { readonly send: true; readonly token: string }
  | { readonly send: false; readonly because: 'off' | 'no_consent' | 'not_needed' };

type RecoveryNotification = Extract<Notification, { readonly type: 'abandoned_checkout' }>;

export class RecoverCheckouts {
  readonly #deps: RecoveryDependencies;

  constructor(deps: RecoveryDependencies) {
    this.#deps = deps;
  }

  async #decide(storeId: Uuid, cart: AbandonedCart): Promise<Decision> {
    if (!cart.isLive || cart.lines.length === 0) return { send: false, because: 'not_needed' };
    const [{ enabled }, isEntitled] = await Promise.all([
      this.#deps.settings(),
      this.#deps.isEntitled(storeId),
    ]);
    if (!enabled || !isEntitled) return { send: false, because: 'off' };
    const invited = await this.#deps.audience.invited(storeId, {
      email: cart.email,
      agreedAt: cart.marketingOptIn ? cart.changedAt : null,
    });
    if (invited === null) return { send: false, because: 'no_consent' };
    // Whoever has bought since, with another cart, needs no reminder.
    const hasOrdered = await this.#deps.orders.hasOrderedSince(invited.customerId, cart.changedAt);
    return hasOrdered
      ? { send: false, because: 'not_needed' }
      : { send: true, token: invited.token };
  }

  /** From `checkout.abandoned`, in the event's unit of work; how many emails were asked for. */
  async announce(storeId: Uuid, cartId: Uuid): Promise<number> {
    const { carts, clock, emails, ids, requests } = this.#deps;
    await this.#deps.copying();
    const cart = await carts.find(cartId);
    if (cart === null) return 0;
    const decision = await this.#decide(storeId, cart);
    if (!decision.send) {
      await carts.noteEmail(cartId, decision.because);
      return 0;
    }
    const id = ids.next();
    const added = await emails().add(
      {
        id,
        type: 'abandoned_checkout',
        isTest: false,
        toEmail: cart.email,
        related: { type: 'cart', id: cartId },
        detailId: null,
        // One per cart, however often it is left.
        dedupeKey: `abandoned_checkout:${cartId}`,
      },
      clock.now(),
    );
    if (!added) return 0;
    await carts.noteEmail(cartId, 'queued');
    await requests.request(id);
    return 1;
  }

  /** What the email says as it is sent; `null` when it is no longer to be. */
  async prepare(
    storeId: Uuid,
    cartId: Uuid,
    look: StoreLook,
  ): Promise<RecoveryNotification | null> {
    const { carts, discounts, settings } = this.#deps;
    const cart = await carts.find(cartId);
    if (cart === null) return null;
    const decision = await this.#decide(storeId, cart);
    if (!decision.send) {
      await carts.noteEmail(cartId, decision.because);
      return null;
    }
    const { discountCode } = await settings();
    // A cart keeps the code its shopper entered: there is one per cart.
    const code =
      discountCode === '' || cart.discountCodes.length > 0
        ? null
        : await discounts.offered(discountCode);
    const token = await carts.openingToken(cartId);
    const id = encodeTypeId(ID_PREFIXES.cart, cartId);
    const url = new URL(`${look.url}/cart/restore/${id}/${token}`);
    if (code !== null) url.searchParams.set('code', code);
    return {
      type: 'abandoned_checkout',
      lines: cart.lines,
      value: cart.value,
      discountCode: code,
      url: url.href,
      unsubscribeUrl: `${look.url}/email-preferences/${decision.token}`,
    };
  }

  settled(cartId: Uuid, status: 'sent' | 'failed'): Promise<void> {
    return this.#deps.carts.noteEmail(cartId, status);
  }
}
