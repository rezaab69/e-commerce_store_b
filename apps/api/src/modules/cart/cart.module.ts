import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import { Queue } from 'bullmq';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { CatalogModule, StorefrontCatalog } from '../catalog/index.ts';
import { CustomersModule } from '../customers/index.ts';
import { CartDiscounts, DiscountsModule } from '../discounts/index.ts';
import { InventoryAvailability, InventoryModule } from '../inventory/index.ts';
import { MediaModule } from '../media/index.ts';
import { StoreTaxes, TaxModule } from '../tax/index.ts';
import { TenancyWorkerModule } from '../tenancy/index.ts';
import { CartUseCases } from './application/carts.ts';
import { CartCleanup } from './application/cleanup.ts';
import { CART_SCHEDULED_QUEUE } from './cart.tokens.ts';
import { cartTokens } from './infrastructure/cart-tokens.ts';
import { cartRepositoryOf } from './infrastructure/postgres-cart-repository.ts';
import {
  CartCleanupProcessor,
  CartCleanupScheduleProcessor,
} from './interface/cart-cleanup.processor.ts';
import { CartsController } from './interface/carts.controller.ts';

/** The cart module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [
    CatalogModule,
    CustomersModule,
    DiscountsModule,
    InventoryModule,
    MediaModule,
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
        CartDiscounts,
        StoreTaxes,
      ],
      useFactory: (
        env: ApiEnv,
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        catalog: StorefrontCatalog,
        stock: InventoryAvailability,
        discounts: CartDiscounts,
        taxes: StoreTaxes,
      ) =>
        new CartUseCases({
          clock,
          ids,
          carts: cartRepositoryOf(units),
          catalog,
          stock,
          discounts,
          taxes,
          tokens: cartTokens,
          lifetimeDays: env.CART_LIFETIME_DAYS,
        }),
    },
  ],
})
export class CartModule {}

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
  imports: [TenancyWorkerModule],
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
  ],
  exports: [CartCleanupProcessor, CartCleanupScheduleProcessor],
})
export class CartWorkerModule {}
