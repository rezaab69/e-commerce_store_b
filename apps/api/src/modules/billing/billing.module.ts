import { Module } from '@nestjs/common';
import type { Clock } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';

import type { CacheInvalidationBus } from '../../runtime/cache/cache-invalidation.ts';
import { CACHE_INVALIDATION, CLOCK, DATABASE } from '../../runtime/tokens.ts';
import { EntitlementsService } from './application/entitlements-service.ts';
import { PlanCatalog } from './application/plan-catalog.ts';
import { BillingSubscriptions } from './application/subscriptions.ts';
import { UsageMeters } from './application/usage.ts';
import { PostgresBillingRepository } from './infrastructure/postgres-billing-repository.ts';
import { PostgresPlanCatalog } from './infrastructure/postgres-plan-catalog.ts';
import { UsageController } from './interface/usage.controller.ts';

/** What the billing module offers other modules, in either process; its responsibility is its row in system architecture §6.1. */
@Module({
  providers: [
    {
      provide: PostgresBillingRepository,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new PostgresBillingRepository(db),
    },
    {
      provide: EntitlementsService,
      inject: [PostgresBillingRepository, CLOCK, CACHE_INVALIDATION],
      useFactory: (
        repository: PostgresBillingRepository,
        clock: Clock,
        invalidation: CacheInvalidationBus,
      ) => new EntitlementsService(repository, clock, invalidation),
    },
    {
      provide: BillingSubscriptions,
      inject: [PostgresBillingRepository],
      useFactory: (repository: PostgresBillingRepository) => new BillingSubscriptions(repository),
    },
    {
      provide: PlanCatalog,
      inject: [DATABASE, CLOCK, EntitlementsService],
      useFactory: (db: RuntimeDatabase, clock: Clock, entitlements: EntitlementsService) =>
        new PlanCatalog(new PostgresPlanCatalog(db), clock, entitlements),
    },
    {
      // Each module that has what a plan limits registers its counter (`UsageMeters.register`).
      provide: UsageMeters,
      inject: [EntitlementsService],
      useFactory: (entitlements: EntitlementsService) => new UsageMeters(entitlements),
    },
  ],
  exports: [EntitlementsService, BillingSubscriptions, PlanCatalog, UsageMeters],
})
export class BillingModule {}

/** The billing module's routes, in the HTTP process alone. */
@Module({ imports: [BillingModule], controllers: [UsageController] })
export class BillingApiModule {}
