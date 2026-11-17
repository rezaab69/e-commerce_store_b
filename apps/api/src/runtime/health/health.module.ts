import { Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';

import type { ApiEnv } from '../../env.ts';
import { databaseCheck } from '../database/database.module.ts';
import { API_ENV, DATABASE_POOL, READINESS_CHECKS, VALKEY, VERSION_INFO } from '../tokens.ts';
import { valkeyCheck } from '../valkey/valkey.module.ts';
import { readPackageVersion, type VersionInfo } from '../version.ts';
import { HealthController } from './health.controller.ts';
import { type DependencyCheck, ReadinessService } from './readiness.ts';

@Module({
  controllers: [HealthController],
  providers: [
    ReadinessService,
    {
      provide: READINESS_CHECKS,
      inject: [DATABASE_POOL, VALKEY],
      useFactory: (pool: Pool, valkey: Redis): DependencyCheck[] => [
        databaseCheck(pool),
        valkeyCheck(valkey),
      ],
    },
    {
      provide: VERSION_INFO,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): VersionInfo => ({
        service: 'api',
        version: readPackageVersion(),
        commit: env.RELEASE_COMMIT ?? null,
      }),
    },
  ],
  exports: [ReadinessService],
})
export class HealthModule {}
