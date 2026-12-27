import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ANALYTICS_REPORT_MAX } from '@sb/contracts';
import type { Clock, IdGenerator } from '@sb/core';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { EveryStoreProcessor } from '../../runtime/queue/every-store.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CLOCK, ID_GENERATOR, VALKEY } from '../../runtime/tokens.ts';
import { BillingModule } from '../billing/index.ts';
import { CartAttributions, CartModule } from '../cart/index.ts';
import { CatalogModule, CatalogProducts } from '../catalog/index.ts';
import { CustomersModule, PersonalData } from '../customers/index.ts';
import { InventoryModule, InventoryTransfer } from '../inventory/index.ts';
import {
  ORDER_REPORTS,
  OrderLookups,
  type OrderReports,
  OrdersModule,
  OrdersWorkerModule,
} from '../orders/index.ts';
import { StoreDirectory, TenancyModule, TenancyWorkerModule } from '../tenancy/index.ts';
import {
  ANALYTICS_SCHEDULED_QUEUE,
  CONSENT_CLEANUP_SCHEDULE,
  COUNT_VISITS_SCHEDULE,
} from './analytics.tokens.ts';
import { ConsentRecords } from './application/consent.ts';
import { CountVisits } from './application/counting.ts';
import { ShowOverview } from './application/overview.ts';
import { RecordPurchases, RecordVisits } from './application/recording.ts';
import { ShowReports } from './application/reports.ts';
import { visitPersonalData } from './infrastructure/visit-personal-data.ts';
import {
  consentCleanupJob,
  consentCleanupScheduleJob,
  countVisitsJob,
  countVisitsScheduleJob,
} from './infrastructure/analytics-jobs.ts';
import { consentRecordsOf } from './infrastructure/postgres-consent-records.ts';
import { analyticsStoreOf } from './infrastructure/postgres-analytics-store.ts';
import { ValkeyVisitSessions } from './infrastructure/valkey-visit-sessions.ts';
import { AnalyticsController } from './interface/analytics.controller.ts';
import { ConsentCleanupProcessor } from './interface/consent-cleanup.processor.ts';
import { CountVisitsProcessor } from './interface/count-visits.processor.ts';
import { PurchasesSubscriber } from './interface/purchases.subscriber.ts';
import { StorefrontEventsController } from './interface/storefront-events.controller.ts';

const consentProvider = {
  provide: ConsentRecords,
  inject: [CLOCK, UnitOfWork],
  useFactory: (clock: Clock, units: UnitOfWork) =>
    new ConsentRecords({ clock, records: consentRecordsOf(units) }),
};

/** The analytics module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [
    BillingModule,
    CartModule,
    CatalogModule,
    CustomersModule,
    InventoryModule,
    OrdersModule,
    TenancyModule,
  ],
  controllers: [AnalyticsController, StorefrontEventsController],
  providers: [
    consentProvider,
    {
      provide: RecordVisits,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, VALKEY, CartAttributions],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        valkey: Redis,
        carts: CartAttributions,
      ) =>
        new RecordVisits({
          clock,
          ids,
          store: analyticsStoreOf(units),
          sessions: new ValkeyVisitSessions(valkey),
          carts,
        }),
    },
    {
      provide: ShowOverview,
      inject: [UnitOfWork, ORDER_REPORTS],
      useFactory: (units: UnitOfWork, orders: () => OrderReports) =>
        new ShowOverview({ orders, store: analyticsStoreOf(units) }),
    },
    {
      provide: ShowReports,
      inject: [UnitOfWork, ORDER_REPORTS, CatalogProducts, InventoryTransfer],
      useFactory: (
        units: UnitOfWork,
        orders: () => OrderReports,
        catalog: CatalogProducts,
        inventory: InventoryTransfer,
      ) =>
        new ShowReports({
          orders,
          store: analyticsStoreOf(units),
          catalog,
          inventory,
          max: ANALYTICS_REPORT_MAX,
        }),
    },
  ],
})
export class AnalyticsModule {
  constructor(@Inject(PersonalData) data: PersonalData, @Inject(UnitOfWork) units: UnitOfWork) {
    data.register('visits', visitPersonalData(units));
  }
}

@Injectable()
class ScheduledQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(ANALYTICS_SCHEDULED_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The analytics module of the worker: orders end their visits, and each hour the days are counted. */
@Module({
  imports: [OrdersWorkerModule, TenancyWorkerModule],
  providers: [
    {
      provide: ANALYTICS_SCHEDULED_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('scheduled', producerQueueOptions(env, 'sb-worker-analytics')),
    },
    ScheduledQueueCloser,
    {
      provide: CountVisits,
      inject: [CLOCK, UnitOfWork],
      useFactory: (clock: Clock, units: UnitOfWork) =>
        new CountVisits({ clock, store: analyticsStoreOf(units) }),
    },
    CountVisitsProcessor,
    consentProvider,
    ConsentCleanupProcessor,
    {
      provide: CONSENT_CLEANUP_SCHEDULE,
      inject: [StoreDirectory, ANALYTICS_SCHEDULED_QUEUE, CLOCK],
      useFactory: (stores: StoreDirectory, queue: Queue, clock: Clock) =>
        new EveryStoreProcessor(consentCleanupScheduleJob, consentCleanupJob, 'day', {
          stores,
          queue,
          clock,
        }),
    },
    {
      provide: COUNT_VISITS_SCHEDULE,
      inject: [StoreDirectory, ANALYTICS_SCHEDULED_QUEUE, CLOCK],
      useFactory: (stores: StoreDirectory, queue: Queue, clock: Clock) =>
        new EveryStoreProcessor(countVisitsScheduleJob, countVisitsJob, 'hour', {
          stores,
          queue,
          clock,
        }),
    },
    {
      provide: PurchasesSubscriber,
      inject: [ID_GENERATOR, UnitOfWork, OrderLookups],
      useFactory: (ids: IdGenerator, units: UnitOfWork, orders: OrderLookups) =>
        new PurchasesSubscriber(
          new RecordPurchases({ ids, store: analyticsStoreOf(units) }),
          orders,
        ),
    },
  ],
  exports: [
    CONSENT_CLEANUP_SCHEDULE,
    COUNT_VISITS_SCHEDULE,
    ConsentCleanupProcessor,
    CountVisitsProcessor,
    PurchasesSubscriber,
  ],
})
export class AnalyticsWorkerModule {}
