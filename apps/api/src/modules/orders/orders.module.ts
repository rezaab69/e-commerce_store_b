import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Clock, type IdGenerator, invariant } from '@sb/core';
import { Queue } from 'bullmq';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { pdfkitRenderer } from '../../runtime/pdf/pdfkit-renderer.ts';
import { EveryStoreProcessor } from '../../runtime/queue/every-store.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import {
  CustomersModule,
  CustomersWorkerModule,
  OrderCustomers,
  PersonalData,
} from '../customers/index.ts';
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
import {
  GetInvoiceSettings,
  OrderNumbers,
  StoreBusiness,
  StoreDirectory,
  TenancyModule,
  TenancyWorkerModule,
} from '../tenancy/index.ts';
import { DisputeOrders } from './application/disputing.ts';
import { FulfillOrders } from './application/fulfilling.ts';
import { OrderDocuments } from './application/documents.ts';
import { HeldPayments } from './application/holding.ts';
import { ManageOrders } from './application/managing.ts';
import { OrderTransfer } from './application/order-transfer.ts';
import { PlaceOrder } from './application/placing.ts';
import type { ManagingDependencies } from './application/ports.ts';
import { MakeRefunds, RefundOrders } from './application/refunding.ts';
import { orderPersonalData, ordersOfPerson } from './infrastructure/order-personal-data.ts';
import {
  reviewHeldPaymentsJob,
  reviewHeldPaymentsScheduleJob,
} from './infrastructure/held-payment-jobs.ts';
import { invoicesOf } from './infrastructure/postgres-invoices.ts';
import { OutboxOrderEvents } from './infrastructure/order-events.ts';
import { KeyedOrderTokens } from './infrastructure/order-tokens.ts';
import { OrderLookups } from './infrastructure/order-lookups.ts';
import { orderReportsOf } from './infrastructure/postgres-order-reports.ts';
import { orderRepositoryOf } from './infrastructure/postgres-order-repository.ts';
import { CustomerTotalsSubscriber } from './interface/customer-totals.subscriber.ts';
import {
  ActOnPaymentProcessor,
  PaymentActionSubscriber,
  ReviewHeldPaymentsProcessor,
} from './interface/held-payments.ts';
import { DisputeNewsSubscriber } from './interface/dispute-news.ts';
import { OrdersController } from './interface/orders.controller.ts';
import { ORDER_REPORTS, OrderReportsController } from './interface/order-reports.controller.ts';
import { OrderNotices } from './interface/order-notices.ts';
import { MakeRefundProcessor, RefundRequestSubscriber } from './interface/refund-requests.ts';
import { StorefrontOrdersController } from './interface/storefront-orders.controller.ts';
import { HELD_PAYMENTS_SCHEDULE, ORDERS_SCHEDULED_QUEUE } from './orders.tokens.ts';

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

const lookupsProvider = {
  provide: OrderLookups,
  inject: [UnitOfWork],
  useFactory: (units: UnitOfWork) => new OrderLookups(units),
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

const heldPaymentsProvider = {
  provide: HeldPayments,
  inject: [MANAGING_DEPENDENCIES, PaymentSessions, UnitOfWork],
  useFactory: (deps: ManagingDependencies, sessions: PaymentSessions, units: UnitOfWork) =>
    new HeldPayments({ ...deps, sessions, units }),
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
  controllers: [OrdersController, OrderReportsController, StorefrontOrdersController],
  providers: [
    {
      provide: ORDER_REPORTS,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => orderReportsOf(units),
    },
    placeOrderProvider,
    lookupsProvider,
    managingProvider,
    heldPaymentsProvider,
    {
      provide: OrderDocuments,
      inject: [
        CLOCK,
        ID_GENERATOR,
        UnitOfWork,
        OrderNumbers,
        GetInvoiceSettings,
        StoreBusiness,
        StoreDirectory,
      ],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        numbers: OrderNumbers,
        settings: GetInvoiceSettings,
        business: StoreBusiness,
        stores: StoreDirectory,
      ) =>
        new OrderDocuments({
          clock,
          ids,
          orders: orderRepositoryOf(units),
          invoices: invoicesOf(units),
          numbers,
          settings: () => settings.execute(),
          sellerOf: async (storeId) => {
            const store = await stores.publicStore(storeId);
            invariant(store !== null, `Store ${storeId} is unknown`);
            const { taxId } = await settings.execute();
            const { name, defaultLocale: locale, timezone: timeZone } = store;
            const { address, contactEmail, legalName } = await business.current();
            return {
              name,
              legalName,
              contactEmail,
              taxId,
              locale,
              timeZone,
              countryCode: store.countryCode,
              address,
            };
          },
          pdf: pdfkitRenderer,
        }),
    },
    ...[DisputeOrders, ManageOrders, FulfillOrders, RefundOrders].map((UseCases) => ({
      provide: UseCases,
      inject: [MANAGING_DEPENDENCIES],
      useFactory: (deps: ManagingDependencies) => new UseCases(deps),
    })),
  ],
  exports: [HeldPayments, ManageOrders, ORDER_REPORTS, OrderLookups, PlaceOrder],
})
export class OrdersModule {
  constructor(@Inject(PersonalData) data: PersonalData, @Inject(UnitOfWork) units: UnitOfWork) {
    data.register('orders', orderPersonalData(units));
    data.findOrdersWith(ordersOfPerson(units));
  }
}

/** The queue refunds wait in for their provider. */
const REFUNDS_QUEUE = Symbol('REFUNDS_QUEUE');

@Injectable()
class RefundsQueueCloser implements OnApplicationShutdown {
  readonly #queues: readonly Queue[];

  constructor(
    @Inject(REFUNDS_QUEUE) refunds: Queue,
    @Inject(ORDERS_SCHEDULED_QUEUE) scheduled: Queue,
  ) {
    this.#queues = [refunds, scheduled];
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.#queues.map((queue) => queue.close()));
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
    lookupsProvider,
    managingProvider,
    {
      provide: REFUNDS_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('payments', producerQueueOptions(env, 'sb-worker-refunds')),
    },
    RefundsQueueCloser,
    heldPaymentsProvider,
    {
      // For the export of orders (ORD-007).
      provide: OrderTransfer,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => new OrderTransfer(orderRepositoryOf(units)),
    },
    {
      provide: ORDERS_SCHEDULED_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('scheduled', producerQueueOptions(env, 'sb-worker-orders')),
    },
    {
      provide: PaymentActionSubscriber,
      inject: [REFUNDS_QUEUE, UnitOfWork],
      useFactory: (queue: Queue, units: UnitOfWork) => new PaymentActionSubscriber(queue, units),
    },
    ...[ActOnPaymentProcessor, ReviewHeldPaymentsProcessor].map((Processor) => ({
      provide: Processor,
      inject: [HeldPayments, UnitOfWork],
      useFactory: (held: HeldPayments, units: UnitOfWork) => new Processor(held, units),
    })),
    {
      provide: HELD_PAYMENTS_SCHEDULE,
      inject: [StoreDirectory, ORDERS_SCHEDULED_QUEUE, CLOCK],
      useFactory: (stores: StoreDirectory, queue: Queue, clock: Clock) =>
        new EveryStoreProcessor(reviewHeldPaymentsScheduleJob, reviewHeldPaymentsJob, 'hour', {
          stores,
          queue,
          clock,
        }),
    },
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
      provide: DisputeNewsSubscriber,
      inject: [MANAGING_DEPENDENCIES],
      useFactory: (deps: ManagingDependencies) =>
        new DisputeNewsSubscriber(new DisputeOrders(deps)),
    },
    {
      provide: CustomerTotalsSubscriber,
      inject: [UnitOfWork, OrderCustomers],
      useFactory: (units: UnitOfWork, customers: OrderCustomers) =>
        new CustomerTotalsSubscriber(orderRepositoryOf(units), customers),
    },
  ],
  exports: [
    ActOnPaymentProcessor,
    CustomerTotalsSubscriber,
    DisputeNewsSubscriber,
    HELD_PAYMENTS_SCHEDULE,
    HeldPayments,
    MakeRefundProcessor,
    OrderLookups,
    OrderNotices,
    OrderTransfer,
    PaymentActionSubscriber,
    PlaceOrder,
    RefundRequestSubscriber,
    ReviewHeldPaymentsProcessor,
  ],
})
export class OrdersWorkerModule {}
