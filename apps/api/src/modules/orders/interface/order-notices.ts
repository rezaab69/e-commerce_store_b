// An order as the emails about it tell it (NTF-001; commerce flows §13), for the notifications
// module: what its shopper sees on the order's page, the page's own address, and which shipment or
// refund is which. Read in the caller's open unit of work.
import { StorefrontOrder } from '@sb/contracts';
import { type CurrencyCode, type Money, money, type Uuid } from '@sb/core';
import type { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { CancelReason, OrderTokens, RefundRecord } from '../application/ports.ts';
import { orderRepositoryOf } from '../infrastructure/postgres-order-repository.ts';
import { storefrontOrderBody } from './order-bodies.ts';

type OrderView = z.output<typeof StorefrontOrder>;

export interface OrderNotice {
  readonly id: Uuid;
  /** The language the shopper bought in. */
  readonly locale: string;
  readonly statusToken: string;
  /** Without its images. */
  readonly order: OrderView;
  readonly cancelReason: CancelReason | null;
  readonly shipments: ReadonlyMap<Uuid, OrderView['fulfillments'][number]>;
  readonly refunds: ReadonlyMap<
    Uuid,
    { readonly amount: Money; readonly method: RefundRecord['method'] }
  >;
}

export class OrderNotices {
  readonly #orders: ReturnType<typeof orderRepositoryOf>;
  readonly #tokens: Pick<OrderTokens, 'recover'>;

  constructor(units: UnitOfWork, tokens: Pick<OrderTokens, 'recover'>) {
    this.#orders = orderRepositoryOf(units);
    this.#tokens = tokens;
  }

  async find(orderId: Uuid): Promise<OrderNotice | null> {
    const whole = await this.#orders().find(orderId, { lock: false });
    if (whole === null) return null;
    const { order, fulfillments, refunds } = whole;
    const view = StorefrontOrder.parse(storefrontOrderBody(whole, new Map()));
    // Verified boundary: an order is stored in one of the platform's currencies.
    const currency = order.currencyCode as CurrencyCode;
    return {
      id: order.id,
      locale: order.locale,
      statusToken: this.#tokens.recover(order.id, order.statusTokenHash),
      order: view,
      cancelReason: order.cancelReason,
      shipments: new Map(
        fulfillments.flatMap(({ id }, index) => {
          const shipment = view.fulfillments[index];
          return shipment === undefined ? [] : [[id, shipment] as const];
        }),
      ),
      refunds: new Map(
        refunds.map(({ id, amount, method }) => [id, { amount: money(amount, currency), method }]),
      ),
    };
  }
}
