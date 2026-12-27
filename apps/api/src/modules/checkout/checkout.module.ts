import { setTimeout as sleep } from 'node:timers/promises';

import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CLOCK, ERROR_REPORTER, ID_GENERATOR, LOGGER } from '../../runtime/tokens.ts';
import {
  CartLocks,
  CartModule,
  CartUseCases,
  CartWorkerModule,
  PreparedCartLinks,
  PreparedCarts,
} from '../cart/index.ts';
import {
  CustomerNames,
  CustomersModule,
  CustomersWorkerModule,
  OrderCustomers,
  PersonalData,
} from '../customers/index.ts';
import { DiscountRedemptions, DiscountsModule, DiscountsWorkerModule } from '../discounts/index.ts';
import { DomainsModule } from '../domains/index.ts';
import {
  InventoryModule,
  InventoryReservations,
  InventoryWorkerModule,
} from '../inventory/index.ts';
import { MediaModule } from '../media/index.ts';
import {
  HeldPayments,
  ManageOrders,
  OrdersModule,
  OrdersWorkerModule,
  PlaceOrder,
} from '../orders/index.ts';
import {
  PaymentMethods,
  PaymentSessions,
  PaymentsModule,
  PaymentsWorkerModule,
} from '../payments/index.ts';
import {
  GetCheckoutSettings,
  OrderNumbers,
  TenancyModule,
  TenancyWorkerModule,
} from '../tenancy/index.ts';
import { Checkout } from './application/checkout.ts';
import { CompleteCheckout } from './application/completing.ts';
import { DraftInvoices, DraftOrders } from './application/draft-orders.ts';
import { CHECKOUT_PAYMENTS_QUEUE, CHECKOUT_SCHEDULED_QUEUE } from './checkout.tokens.ts';
import { draftPersonalData } from './infrastructure/draft-personal-data.ts';
import { QueuedCheckoutWork } from './infrastructure/checkout-jobs.ts';
import { CheckoutMetrics } from './infrastructure/checkout-measures.ts';
import { draftOrderEvents } from './infrastructure/draft-order-events.ts';
import { draftOrdersOf } from './infrastructure/postgres-draft-orders.ts';
import { AbandonedCheckoutsController } from './interface/abandoned-checkouts.controller.ts';
import { CheckoutController } from './interface/checkout.controller.ts';
import { DraftOrdersController } from './interface/draft-orders.controller.ts';
import {
  CheckoutSweepProcessor,
  CheckoutSweepScheduleProcessor,
  SettleCheckoutProcessor,
} from './interface/checkout.processors.ts';
import { PaymentOutcomeSubscriber } from './interface/payment-outcome.subscriber.ts';

@Injectable()
class PaymentsQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(CHECKOUT_PAYMENTS_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

const wait = (ms: number): Promise<void> => sleep(ms);

const providers = [
  {
    provide: CHECKOUT_PAYMENTS_QUEUE,
    inject: [API_ENV],
    useFactory: (env: ApiEnv): Queue =>
      new Queue('payments', producerQueueOptions(env, 'sb-checkout')),
  },
  PaymentsQueueCloser,
  {
    provide: QueuedCheckoutWork,
    inject: [CHECKOUT_PAYMENTS_QUEUE, UnitOfWork, LOGGER, ERROR_REPORTER],
    useFactory: (queue: Queue, units: UnitOfWork, logger: Logger, errors: ErrorReporter) =>
      new QueuedCheckoutWork(queue, units, (error) => {
        logger.error(
          { event: 'checkout.settle_not_queued', err: error },
          'The settling of a payment could not be queued: the hourly sweep finds it',
        );
        errors.report(error);
      }),
  },
  {
    provide: CompleteCheckout,
    inject: [
      CLOCK,
      ID_GENERATOR,
      UnitOfWork,
      CartLocks,
      PaymentSessions,
      InventoryReservations,
      DiscountRedemptions,
      OrderCustomers,
      PlaceOrder,
      HeldPayments,
      LOGGER,
      ERROR_REPORTER,
    ],
    useFactory: (
      clock: Clock,
      ids: IdGenerator,
      units: UnitOfWork,
      locks: CartLocks,
      payments: PaymentSessions,
      stock: InventoryReservations,
      discounts: DiscountRedemptions,
      customers: OrderCustomers,
      orders: PlaceOrder,
      held: HeldPayments,
      logger: Logger,
      errors: ErrorReporter,
    ) =>
      new CompleteCheckout({
        clock,
        measures: new CheckoutMetrics(units),
        ids,
        units,
        locks,
        payments,
        stock,
        discounts,
        customers,
        orders,
        drafts: draftOrdersOf(units),
        held,
        alert: (message, about) => {
          logger.error({ event: 'checkout.payment_without_order', ...about }, message);
          errors.report(new Error(message));
        },
        wait,
      }),
  },
];

/** The checkout module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [
    CartModule,
    CustomersModule,
    DiscountsModule,
    DomainsModule,
    InventoryModule,
    MediaModule,
    OrdersModule,
    PaymentsModule,
    TenancyModule,
  ],
  controllers: [AbandonedCheckoutsController, CheckoutController, DraftOrdersController],
  providers: [
    ...providers,
    {
      provide: DraftOrders,
      inject: [
        CLOCK,
        ID_GENERATOR,
        UnitOfWork,
        PreparedCarts,
        PreparedCartLinks,
        CustomerNames,
        OrderNumbers,
        CompleteCheckout,
        ManageOrders,
        GetCheckoutSettings,
      ],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        carts: PreparedCarts,
        links: PreparedCartLinks,
        customers: CustomerNames,
        numbers: OrderNumbers,
        completion: CompleteCheckout,
        orders: ManageOrders,
        settings: GetCheckoutSettings,
      ) =>
        new DraftOrders({
          clock,
          ids,
          drafts: draftOrdersOf(units),
          carts,
          links,
          customers,
          numbers,
          completion,
          orders,
          settings,
          events: draftOrderEvents(units),
        }),
    },
    {
      provide: Checkout,
      inject: [
        CLOCK,
        ID_GENERATOR,
        UnitOfWork,
        CartUseCases,
        CartLocks,
        PaymentSessions,
        PaymentMethods,
        InventoryReservations,
        DiscountRedemptions,
        GetCheckoutSettings,
        QueuedCheckoutWork,
        CompleteCheckout,
      ],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        carts: CartUseCases,
        locks: CartLocks,
        payments: PaymentSessions,
        methods: PaymentMethods,
        stock: InventoryReservations,
        discounts: DiscountRedemptions,
        settings: GetCheckoutSettings,
        work: QueuedCheckoutWork,
        completion: CompleteCheckout,
      ) =>
        new Checkout(
          {
            clock,
            ids,
            units,
            carts,
            locks,
            payments,
            methods,
            stock,
            discounts,
            settings,
            work,
            wait,
          },
          completion,
        ),
    },
  ],
})
export class CheckoutModule {
  constructor(@Inject(PersonalData) data: PersonalData, @Inject(UnitOfWork) units: UnitOfWork) {
    data.register('drafts', draftPersonalData(units));
  }
}

@Injectable()
class ScheduledQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(CHECKOUT_SCHEDULED_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The checkout module of the worker: payments settled by events, by time and by the sweep. */
@Module({
  imports: [
    CartWorkerModule,
    CustomersWorkerModule,
    DiscountsWorkerModule,
    InventoryWorkerModule,
    OrdersWorkerModule,
    PaymentsWorkerModule,
    TenancyWorkerModule,
  ],
  providers: [
    ...providers,
    {
      provide: CHECKOUT_SCHEDULED_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('scheduled', producerQueueOptions(env, 'sb-worker-checkout')),
    },
    ScheduledQueueCloser,
    {
      // The email with a draft's link (ORD-008).
      provide: DraftInvoices,
      inject: [UnitOfWork, PreparedCartLinks],
      useFactory: (units: UnitOfWork, links: PreparedCartLinks) =>
        new DraftInvoices(draftOrdersOf(units), links),
    },
    {
      provide: PaymentOutcomeSubscriber,
      inject: [QueuedCheckoutWork],
      useFactory: (work: QueuedCheckoutWork) => new PaymentOutcomeSubscriber(work),
    },
    SettleCheckoutProcessor,
    CheckoutSweepProcessor,
    CheckoutSweepScheduleProcessor,
  ],
  exports: [
    DraftInvoices,
    PaymentOutcomeSubscriber,
    SettleCheckoutProcessor,
    CheckoutSweepProcessor,
    CheckoutSweepScheduleProcessor,
  ],
})
export class CheckoutWorkerModule {}
