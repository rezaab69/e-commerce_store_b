import { Module } from '@nestjs/common';
import type { Clock } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';

import type { CacheInvalidationBus } from '../../runtime/cache/cache-invalidation.ts';
import { CACHE_INVALIDATION, CLOCK, DATABASE } from '../../runtime/tokens.ts';
import { EntitlementsService } from './application/entitlements-service.ts';
import { BillingSubscriptions } from './application/subscriptions.ts';
import { PostgresBillingRepository } from './infrastructure/postgres-billing-repository.ts';

/** The billing module of the HTTP process; its responsibility is its row in system architecture §6.1. */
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
  ],
  exports: [EntitlementsService, BillingSubscriptions],
})
export class BillingModule {}
