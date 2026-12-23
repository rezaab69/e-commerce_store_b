import { Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { API_ENV, CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { MediaModule } from '../media/index.ts';
import { OrderNumbers, TenancyModule, TenancyWorkerModule } from '../tenancy/index.ts';
import { PlaceOrder } from './application/placing.ts';
import { OutboxOrderEvents } from './infrastructure/order-events.ts';
import { KeyedOrderTokens } from './infrastructure/order-tokens.ts';
import { orderRepositoryOf } from './infrastructure/postgres-order-repository.ts';
import { StorefrontOrdersController } from './interface/storefront-orders.controller.ts';

const placeOrderProvider = {
  provide: PlaceOrder,
  inject: [API_ENV, CLOCK, ID_GENERATOR, UnitOfWork, OrderNumbers],
  useFactory: (
    env: ApiEnv,
    clock: Clock,
    ids: IdGenerator,
    units: UnitOfWork,
    numbers: OrderNumbers,
  ) =>
    new PlaceOrder({
      clock,
      ids,
      orders: orderRepositoryOf(units),
      numbers,
      tokens: new KeyedOrderTokens(env.PREVIEW_TOKEN_KEYS),
      events: new OutboxOrderEvents(units),
    }),
};

/** The orders module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [MediaModule, TenancyModule],
  controllers: [StorefrontOrdersController],
  providers: [placeOrderProvider],
  exports: [PlaceOrder],
})
export class OrdersModule {}

/** The orders module of the worker, where payments whose shopper never returned complete. */
@Module({
  imports: [TenancyWorkerModule],
  providers: [placeOrderProvider],
  exports: [PlaceOrder],
})
export class OrdersWorkerModule {}
