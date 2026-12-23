import { Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { API_ENV, CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { CustomersModule, CustomersWorkerModule, OrderCustomers } from '../customers/index.ts';
import { IdentityModule } from '../identity/index.ts';
import { InventoryModule, InventoryReservations } from '../inventory/index.ts';
import { MediaModule } from '../media/index.ts';
import { OrderPayments, PaymentsModule } from '../payments/index.ts';
import { OrderNumbers, TenancyModule, TenancyWorkerModule } from '../tenancy/index.ts';
import { ManageOrders } from './application/managing.ts';
import { PlaceOrder } from './application/placing.ts';
import { OutboxOrderEvents } from './infrastructure/order-events.ts';
import { KeyedOrderTokens } from './infrastructure/order-tokens.ts';
import { orderRepositoryOf } from './infrastructure/postgres-order-repository.ts';
import { CustomerTotalsSubscriber } from './interface/customer-totals.subscriber.ts';
import { OrdersController } from './interface/orders.controller.ts';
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
  imports: [
    CustomersModule,
    IdentityModule,
    InventoryModule,
    MediaModule,
    PaymentsModule,
    TenancyModule,
  ],
  controllers: [OrdersController, StorefrontOrdersController],
  providers: [
    placeOrderProvider,
    {
      provide: ManageOrders,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, InventoryReservations, OrderPayments],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        stock: InventoryReservations,
        payments: OrderPayments,
      ) =>
        new ManageOrders({
          clock,
          ids,
          orders: orderRepositoryOf(units),
          events: new OutboxOrderEvents(units),
          stock,
          payments,
        }),
    },
  ],
  exports: [PlaceOrder],
})
export class OrdersModule {}

/**
 * The orders module of the worker, where payments whose shopper never returned complete, and the
 * customers' totals follow the orders.
 */
@Module({
  imports: [CustomersWorkerModule, TenancyWorkerModule],
  providers: [
    placeOrderProvider,
    {
      provide: CustomerTotalsSubscriber,
      inject: [UnitOfWork, OrderCustomers],
      useFactory: (units: UnitOfWork, customers: OrderCustomers) =>
        new CustomerTotalsSubscriber(orderRepositoryOf(units), customers),
    },
  ],
  exports: [CustomerTotalsSubscriber, PlaceOrder],
})
export class OrdersWorkerModule {}
