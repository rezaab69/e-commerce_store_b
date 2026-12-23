// The Storefront API's order route (P4.7.6; API design §10.3): the status page of one order, by its
// unguessable token. What merchants do with orders is P4-WP8's Admin API.
import { Controller, Inject } from '@nestjs/common';
import {
  getStorefrontOrder,
  ORDER_TOKEN_PATTERN,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { notFoundError } from '@sb/core';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { MediaAccess } from '../../media/index.ts';
import { PlaceOrder } from '../application/placing.ts';
import { orderBody, orderImageIds } from './order-bodies.ts';

@Controller()
export class StorefrontOrdersController {
  readonly #orders: PlaceOrder;
  readonly #units: UnitOfWork;
  readonly #media: MediaAccess;

  constructor(
    @Inject(PlaceOrder) orders: PlaceOrder,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(MediaAccess) media: MediaAccess,
  ) {
    this.#orders = orders;
    this.#units = units;
    this.#media = media;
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
      return orderBody(order, await this.#media.views(orderImageIds(order)));
    });
  }
}
