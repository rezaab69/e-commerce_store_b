// The Storefront API's order route (P4.7.6; API design §10.3): the status page of one order, by its
// unguessable token; and the orders of a signed-in shopper (SFR-009). What merchants do with orders
// is `orders.controller.ts`.
import { Controller, Headers, Inject } from '@nestjs/common';
import {
  CUSTOMER_TOKEN_HEADER,
  getStorefrontOrder,
  listOwnOrders,
  ORDER_TOKEN_PATTERN,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { notFoundError } from '@sb/core';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { ShopperSessions } from '../../customers/index.ts';
import { MediaAccess } from '../../media/index.ts';
import { PlaceOrder } from '../application/placing.ts';
import { ORDER_POSITION, ORDER_SORT, positionOf } from './order-cursor.ts';
import { orderImageIds, ownOrderBody, storefrontOrderBody } from './order-bodies.ts';

@Controller()
export class StorefrontOrdersController {
  readonly #orders: PlaceOrder;
  readonly #units: UnitOfWork;
  readonly #media: MediaAccess;
  readonly #sessions: ShopperSessions;

  constructor(
    @Inject(PlaceOrder) orders: PlaceOrder,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(MediaAccess) media: MediaAccess,
    @Inject(ShopperSessions) sessions: ShopperSessions,
  ) {
    this.#orders = orders;
    this.#units = units;
    this.#media = media;
    this.#sessions = sessions;
  }

  @Endpoint(getStorefrontOrder)
  async get(
    @CurrentStorefront() { context }: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getStorefrontOrder>,
  ): Promise<RouteReplyBody<typeof getStorefrontOrder, 200>> {
    // A token of the wrong shape names no order, as a wrong one.
    if (!ORDER_TOKEN_PATTERN.test(params.orderToken)) {
      throw new AppErrorException(notFoundError('Order'));
    }
    return this.#units.run(context, async () => {
      const order = orProblem(await this.#orders.byToken(params.orderToken));
      return storefrontOrderBody(order, await this.#media.views(orderImageIds(order)));
    });
  }

  @Endpoint(listOwnOrders)
  async listOwn(
    @CurrentStorefront() { context }: StorefrontCaller,
    @ContractInput() { query }: RouteInput<typeof listOwnOrders>,
    @Headers(CUSTOMER_TOKEN_HEADER) token: string | undefined,
  ): Promise<RouteReplyBody<typeof listOwnOrders, 200>> {
    const after = positionOf(orProblem(decodeCursor(query.cursor, ORDER_SORT, ORDER_POSITION)));
    return this.#units.run(context, async () => {
      const { id } = orProblem(await this.#sessions.customerOf(token));
      const orders = await this.#orders.ofCustomer(id, { after, limit: query.limit + 1 });
      const page = pageOf(orders, query.limit, ORDER_SORT, ({ order }) => [
        order.placedAt.toISOString(),
        order.id,
      ]);
      return {
        data: page.data.map(({ order, statusToken }) => ownOrderBody(order, statusToken)),
        page: page.page,
      };
    });
  }
}
