import { Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';

import type { CacheInvalidationBus } from '../../runtime/cache/cache-invalidation.ts';
import {
  CACHE_INVALIDATION,
  CLOCK,
  DATABASE,
  ID_GENERATOR,
  STAFF_ACCESS,
} from '../../runtime/tokens.ts';
import {
  ConsoleIdentity,
  IdentityModule,
  INVALID_CREDENTIALS,
  type StaffAccount,
} from '../identity/index.ts';
import type { FeatureFlags } from './application/feature-flags.ts';
import { FlagDefinitions } from './application/flag-definitions.ts';
import { StaffSessions } from './application/staff-sessions.ts';
import { DatabaseFlagProvider } from './infrastructure/database-flag-provider.ts';
import { OpenFeatureFlags } from './infrastructure/open-feature-flags.ts';
import {
  PostgresFlagRepository,
  PostgresStaffRepository,
} from './infrastructure/postgres-platform-repositories.ts';
import {
  PostgresStaffSessions,
  staffSessionTokens,
} from './infrastructure/postgres-staff-sessions.ts';
import { ConsoleSessionController } from './interface/console-session.controller.ts';
import { PlatformStaffAccess } from './interface/staff-access.ts';
import { FEATURE_FLAGS, STAFF_SESSIONS } from './platform.tokens.ts';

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

/** The sessions of the platform console, and who is staff, in the HTTP process alone. */
@Module({
  imports: [IdentityModule],
  controllers: [ConsoleSessionController],
  providers: [
    {
      provide: STAFF_SESSIONS,
      inject: [ConsoleIdentity, DATABASE, ID_GENERATOR, CLOCK],
      useFactory: (
        accounts: ConsoleIdentity,
        db: RuntimeDatabase,
        ids: IdGenerator,
        clock: Clock,
      ): StaffSessions<StaffAccount> =>
        new StaffSessions({
          accounts,
          repository: new PostgresStaffSessions(db),
          tokens: staffSessionTokens,
          ids,
          clock,
          refusal: INVALID_CREDENTIALS,
        }),
    },
    { provide: STAFF_ACCESS, useClass: PlatformStaffAccess },
  ],
  exports: [STAFF_ACCESS],
})
export class ConsoleSessionModule {}
