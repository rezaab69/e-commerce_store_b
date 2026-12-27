import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import { Queue } from 'bullmq';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { EveryStoreProcessor } from '../../runtime/queue/every-store.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { CatalogModule, StorefrontCatalog } from '../catalog/index.ts';
import { CustomersModule, PersonalData } from '../customers/index.ts';
import {
  CartDiscounts,
  DiscountRedemptions,
  DiscountsModule,
  DiscountsWorkerModule,
} from '../discounts/index.ts';
import {
  InventoryAvailability,
  InventoryModule,
  InventoryReservations,
  InventoryWorkerModule,
} from '../inventory/index.ts';
import { MediaModule } from '../media/index.ts';
import { PaymentSessions, PaymentsModule, PaymentsWorkerModule } from '../payments/index.ts';
import { ShippingModule, ShippingQuotes } from '../shipping/index.ts';
import { StoreTaxes, TaxModule } from '../tax/index.ts';
import { StoreDirectory, TenancyWorkerModule } from '../tenancy/index.ts';
import { AbandonedCarts } from './application/abandoned.ts';
import { CartUseCases } from './application/carts.ts';
import { CartCleanup } from './application/cleanup.ts';
import { CartLocks } from './application/locks.ts';
import { PreparedCartLinks, PreparedCarts } from './application/prepared.ts';
import { ABANDONED_CHECKOUTS_SCHEDULE, CART_SCHEDULED_QUEUE } from './cart.tokens.ts';
import { cartPersonalData } from './infrastructure/cart-personal-data.ts';
import { CartAttributions } from './infrastructure/cart-attributions.ts';
import { OutboxCartEvents } from './infrastructure/cart-events.ts';
import {
  abandonedCheckoutsJob,
  abandonedCheckoutsScheduleJob,
} from './infrastructure/cart-jobs.ts';
import { cartTokens, recoveryTokens } from './infrastructure/cart-tokens.ts';
import { abandonedCartsOf } from './infrastructure/postgres-abandoned-carts.ts';
import { AbandonedCheckoutsProcessor } from './interface/abandoned-carts.processor.ts';
import { cartRepositoryOf } from './infrastructure/postgres-cart-repository.ts';
import {
  CartCleanupProcessor,
  CartCleanupScheduleProcessor,
} from './interface/cart-cleanup.processor.ts';
import { CartsController } from './interface/carts.controller.ts';

/** Carts being paid for: for the checkout, in both processes, and for a change to such a cart. */
const locksProvider = {
  provide: CartLocks,
  inject: [CLOCK, UnitOfWork, PaymentSessions, InventoryReservations, DiscountRedemptions],
  useFactory: (
    clock: Clock,
    units: UnitOfWork,
    payments: PaymentSessions,
    stock: InventoryReservations,
    discounts: DiscountRedemptions,
  ) => new CartLocks({ clock, units, carts: cartRepositoryOf(units), payments, stock, discounts }),
};

/** Checkouts that were left, for their list and for the emails about them (P6-WP3). */
const abandonedProvider = {
  provide: AbandonedCarts,
  inject: [API_ENV, CLOCK, UnitOfWork],
  useFactory: (env: ApiEnv, clock: Clock, units: UnitOfWork) =>
    new AbandonedCarts({
      clock,
      abandoned: abandonedCartsOf(units),
      events: new OutboxCartEvents(units),
      tokens: cartTokens,
      recoveryToken: recoveryTokens(env.PREVIEW_TOKEN_KEYS),
      lifetimeDays: env.CART_LIFETIME_DAYS,
    }),
};

/** The links customers open their draft orders by (P6-WP7), for the draft and its email. */
const linksProvider = {
  provide: PreparedCartLinks,
  inject: [API_ENV, UnitOfWork],
  useFactory: (env: ApiEnv, units: UnitOfWork) =>
    new PreparedCartLinks({
      carts: cartRepositoryOf(units),
      tokens: cartTokens,
      linkToken: recoveryTokens(env.PREVIEW_TOKEN_KEYS),
    }),
};

/** The cart module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [
    CatalogModule,
    CustomersModule,
    DiscountsModule,
    InventoryModule,
    MediaModule,
    PaymentsModule,
    ShippingModule,
    TaxModule,
  ],
  controllers: [CartsController],
  providers: [
    {
      provide: CartUseCases,
      inject: [
        API_ENV,
        CLOCK,
        ID_GENERATOR,
        UnitOfWork,
        StorefrontCatalog,
        InventoryAvailability,
        InventoryReservations,
        CartDiscounts,
        ShippingQuotes,
        StoreTaxes,
      ],
      useFactory: (
        env: ApiEnv,
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        catalog: StorefrontCatalog,
        stock: InventoryAvailability,
        holds: InventoryReservations,
        discounts: CartDiscounts,
        shipping: ShippingQuotes,
        taxes: StoreTaxes,
      ) =>
        new CartUseCases({
          clock,
          ids,
          carts: cartRepositoryOf(units),
          catalog,
          stock,
          holds,
          discounts,
          shipping,
          taxes,
          events: new OutboxCartEvents(units),
          tokens: cartTokens,
          lifetimeDays: env.CART_LIFETIME_DAYS,
        }),
    },
    locksProvider,
    abandonedProvider,
    linksProvider,
    {
      // Draft orders (P6-WP7).
      provide: PreparedCarts,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, StorefrontCatalog, CartUseCases, PreparedCartLinks],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        catalog: StorefrontCatalog,
        views: CartUseCases,
        links: PreparedCartLinks,
      ) =>
        new PreparedCarts({
          clock,
          ids,
          carts: cartRepositoryOf(units),
          catalog,
          views,
          tokens: cartTokens,
          links,
        }),
    },
    {
      provide: CartAttributions,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => new CartAttributions(units),
    },
  ],
  exports: [
    AbandonedCarts,
    CartAttributions,
    CartLocks,
    CartUseCases,
    PreparedCartLinks,
    PreparedCarts,
  ],
})
export class CartModule {
  constructor(@Inject(PersonalData) data: PersonalData, @Inject(UnitOfWork) units: UnitOfWork) {
    data.register('carts', cartPersonalData(units));
  }
}

@Injectable()
class CartWorkerResources implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(CART_SCHEDULED_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The cart module of the worker: the nightly cleanup of every store's carts (P4.2.1). */
@Module({
  imports: [
    DiscountsWorkerModule,
    InventoryWorkerModule,
    PaymentsWorkerModule,
    TenancyWorkerModule,
  ],
  providers: [
    {
      provide: CART_SCHEDULED_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('scheduled', producerQueueOptions(env, 'sb-worker-cart')),
    },
    CartWorkerResources,
    {
      provide: CartCleanup,
      inject: [API_ENV, CLOCK, UnitOfWork],
      useFactory: (env: ApiEnv, clock: Clock, units: UnitOfWork) =>
        new CartCleanup({
          clock,
          carts: cartRepositoryOf(units),
          lifetimeDays: env.CART_LIFETIME_DAYS,
        }),
    },
    CartCleanupProcessor,
    CartCleanupScheduleProcessor,
    locksProvider,
    linksProvider,
    abandonedProvider,
    AbandonedCheckoutsProcessor,
    {
      provide: ABANDONED_CHECKOUTS_SCHEDULE,
      inject: [StoreDirectory, CART_SCHEDULED_QUEUE, CLOCK],
      useFactory: (stores: StoreDirectory, queue: Queue, clock: Clock) =>
        new EveryStoreProcessor(
          abandonedCheckoutsScheduleJob,
          abandonedCheckoutsJob,
          'tenMinutes',
          // Nobody is reminded of a cart in a store that is out of service.
          { stores: stores.inService, queue, clock },
        ),
    },
  ],
  exports: [
    ABANDONED_CHECKOUTS_SCHEDULE,
    AbandonedCarts,
    AbandonedCheckoutsProcessor,
    CartLocks,
    CartCleanupProcessor,
    CartCleanupScheduleProcessor,
    PreparedCartLinks,
  ],
})
export class CartWorkerModule {}
