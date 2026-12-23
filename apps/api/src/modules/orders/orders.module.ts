import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import { Queue } from 'bullmq';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { CustomersModule, CustomersWorkerModule, OrderCustomers } from '../customers/index.ts';
import { IdentityModule } from '../identity/index.ts';
import {
  InventoryModule,
  InventoryReservations,
  InventoryWorkerModule,
} from '../inventory/index.ts';
import { MediaModule } from '../media/index.ts';
import {
  OrderPayments,
  PaymentSessions,
  PaymentsModule,
  PaymentsWorkerModule,
} from '../payments/index.ts';
import { OrderNumbers, TenancyModule, TenancyWorkerModule } from '../tenancy/index.ts';
import { FulfillOrders } from './application/fulfilling.ts';
import { ManageOrders } from './application/managing.ts';
import { PlaceOrder } from './application/placing.ts';
import type { ManagingDependencies } from './application/ports.ts';
import { MakeRefunds, RefundOrders } from './application/refunding.ts';
import { OutboxOrderEvents } from './infrastructure/order-events.ts';
import { KeyedOrderTokens } from './infrastructure/order-tokens.ts';
import { orderRepositoryOf } from './infrastructure/postgres-order-repository.ts';
import { CustomerTotalsSubscriber } from './interface/customer-totals.subscriber.ts';
import { OrdersController } from './interface/orders.controller.ts';
import { OrderNotices } from './interface/order-notices.ts';
import { MakeRefundProcessor, RefundRequestSubscriber } from './interface/refund-requests.ts';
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

/** What every use case on a placed order needs. */
const MANAGING_DEPENDENCIES = Symbol('MANAGING_DEPENDENCIES');

const managingProvider = {
  provide: MANAGING_DEPENDENCIES,
  inject: [CLOCK, ID_GENERATOR, UnitOfWork, InventoryReservations, OrderPayments],
  useFactory: (
    clock: Clock,
    ids: IdGenerator,
    units: UnitOfWork,
    stock: InventoryReservations,
    payments: OrderPayments,
  ): ManagingDependencies => ({
    clock,
    ids,
    orders: orderRepositoryOf(units),
    events: new OutboxOrderEvents(units),
    stock,
    payments,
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
    managingProvider,
    ...[ManageOrders, FulfillOrders, RefundOrders].map((UseCases) => ({
      provide: UseCases,
      inject: [MANAGING_DEPENDENCIES],
      useFactory: (deps: ManagingDependencies) => new UseCases(deps),
    })),
  ],
  exports: [PlaceOrder],
})
export class OrdersModule {}

/** The queue refunds wait in for their provider. */
const REFUNDS_QUEUE = Symbol('REFUNDS_QUEUE');

@Injectable()
class RefundsQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(REFUNDS_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/**
 * The orders module of the worker, where payments whose shopper never returned complete, refunds go
 * to their provider, and the customers' totals follow the orders.
 */
@Module({
  imports: [
    CustomersWorkerModule,
    InventoryWorkerModule,
    PaymentsWorkerModule,
    TenancyWorkerModule,
  ],
  providers: [
    placeOrderProvider,
    managingProvider,
    {
      provide: REFUNDS_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('payments', producerQueueOptions(env, 'sb-worker-refunds')),
    },
    RefundsQueueCloser,
    {
      // What the emails about an order say (P4-WP10).
      provide: OrderNotices,
      inject: [API_ENV, UnitOfWork],
      useFactory: (env: ApiEnv, units: UnitOfWork) =>
        new OrderNotices(units, new KeyedOrderTokens(env.PREVIEW_TOKEN_KEYS)),
    },
    {
      provide: RefundRequestSubscriber,
      inject: [REFUNDS_QUEUE, UnitOfWork],
      useFactory: (queue: Queue, units: UnitOfWork) => new RefundRequestSubscriber(queue, units),
    },
    {
      provide: MakeRefundProcessor,
      inject: [MANAGING_DEPENDENCIES, PaymentSessions, UnitOfWork],
      useFactory: (deps: ManagingDependencies, payments: PaymentSessions, units: UnitOfWork) =>
        new MakeRefundProcessor(new MakeRefunds(new RefundOrders(deps), payments, units), units),
    },
    {
      provide: CustomerTotalsSubscriber,
      inject: [UnitOfWork, OrderCustomers],
      useFactory: (units: UnitOfWork, customers: OrderCustomers) =>
        new CustomerTotalsSubscriber(orderRepositoryOf(units), customers),
    },
  ],
  exports: [
    CustomerTotalsSubscriber,
    MakeRefundProcessor,
    OrderNotices,
    PlaceOrder,
    RefundRequestSubscriber,
  ],
})
export class OrdersWorkerModule {}
