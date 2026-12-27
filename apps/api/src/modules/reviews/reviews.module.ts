import { Inject, type FactoryProvider, Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { everyStoreSchedule } from '../../runtime/queue/every-store-schedule.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { CatalogModule, CatalogProducts, CatalogWorkerModule } from '../catalog/index.ts';
import { CustomersModule, PersonalData } from '../customers/index.ts';
import { MediaAccess, MediaModule, MediaWorkerModule } from '../media/index.ts';
import { OrderLookups, OrdersModule, OrdersWorkerModule, PlaceOrder } from '../orders/index.ts';
import {
  GetReviewSettings,
  StoreDirectory,
  TenancyModule,
  TenancyWorkerModule,
} from '../tenancy/index.ts';
import { Reviews } from './application/reviews.ts';
import { reviewsOf } from './infrastructure/postgres-reviews.ts';
import { reviewEvents } from './infrastructure/review-events.ts';
import { requestReviewsJob, requestReviewsScheduleJob } from './infrastructure/review-jobs.ts';
import { RequestReviewsProcessor } from './interface/review-requests.processor.ts';
import { ReviewsController, ShopperReviewsController } from './interface/reviews.controller.ts';
import { REVIEW_REQUESTS_SCHEDULE } from './reviews.tokens.ts';

const reviewsProvider: FactoryProvider<Reviews> = {
  provide: Reviews,
  inject: [
    CLOCK,
    ID_GENERATOR,
    UnitOfWork,
    PlaceOrder,
    OrderLookups,
    CatalogProducts,
    MediaAccess,
    GetReviewSettings,
  ],
  useFactory: (
    clock: Clock,
    ids: IdGenerator,
    units: UnitOfWork,
    orders: PlaceOrder,
    lookups: OrderLookups,
    products: CatalogProducts,
    media: MediaAccess,
    settings: GetReviewSettings,
  ) =>
    new Reviews({
      clock,
      ids,
      reviews: reviewsOf(units),
      orders: {
        byToken: (token) => orders.byToken(token),
        sentBetween: (from, to, limit) => lookups.sentBetween(from, to, limit),
        names: (orderIds) => lookups.names(orderIds),
      },
      products: { titles: (productIds) => products.productTitles(productIds) },
      images: (imageIds) => media.views(imageIds),
      settings: () => settings.execute(),
      events: reviewEvents(units),
    }),
};

/** The reviews module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [CatalogModule, CustomersModule, MediaModule, OrdersModule, TenancyModule],
  controllers: [ReviewsController, ShopperReviewsController],
  providers: [reviewsProvider],
  exports: [Reviews],
})
export class ReviewsModule {
  constructor(@Inject(PersonalData) data: PersonalData, @Inject(Reviews) reviews: Reviews) {
    data.register('reviews', {
      read: ({ orderIds }) => reviews.writtenFor(orderIds),
      erase: ({ orderIds }) => reviews.forget(orderIds),
    });
  }
}

/** The reviews module of the worker: it finds the orders whose shoppers are asked for a review. */
@Module({
  imports: [CatalogWorkerModule, MediaWorkerModule, OrdersWorkerModule, TenancyWorkerModule],
  providers: [
    reviewsProvider,
    RequestReviewsProcessor,
    everyStoreSchedule({
      token: REVIEW_REQUESTS_SCHEDULE,
      stores: StoreDirectory,
      job: requestReviewsScheduleJob,
      storeJob: requestReviewsJob,
      period: 'day',
    }),
  ],
  exports: [RequestReviewsProcessor, REVIEW_REQUESTS_SCHEDULE, Reviews],
})
export class ReviewsWorkerModule {}
