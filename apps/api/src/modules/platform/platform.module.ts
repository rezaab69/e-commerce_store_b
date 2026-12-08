import { Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';

import type { CacheInvalidationBus } from '../../runtime/cache/cache-invalidation.ts';
import { CACHE_INVALIDATION, CLOCK, DATABASE, ID_GENERATOR } from '../../runtime/tokens.ts';
import type { FeatureFlags } from './application/feature-flags.ts';
import { FlagDefinitions } from './application/flag-definitions.ts';
import { DatabaseFlagProvider } from './infrastructure/database-flag-provider.ts';
import { OpenFeatureFlags } from './infrastructure/open-feature-flags.ts';
import {
  PostgresFlagRepository,
  PostgresStaffRepository,
} from './infrastructure/postgres-platform-repositories.ts';
import { FEATURE_FLAGS } from './platform.tokens.ts';

/** The platform module of the HTTP process; its responsibility is its row in system architecture §6.1. */
@Module({
  providers: [
    {
      provide: FEATURE_FLAGS,
      inject: [DATABASE, CLOCK, ID_GENERATOR, CACHE_INVALIDATION],
      useFactory: async (
        db: RuntimeDatabase,
        clock: Clock,
        ids: IdGenerator,
        invalidation: CacheInvalidationBus,
      ): Promise<FeatureFlags> => {
        const definitions = new FlagDefinitions(
          new PostgresFlagRepository(db),
          clock,
          invalidation,
        );
        return OpenFeatureFlags.create(
          // The OpenFeature API is process-wide; this application's provider has its own domain.
          `sb-platform-${ids.next()}`,
          new DatabaseFlagProvider(definitions),
          definitions,
          new PostgresStaffRepository(db),
          clock,
          invalidation,
        );
      },
    },
  ],
  exports: [FEATURE_FLAGS],
})
export class PlatformModule {}
