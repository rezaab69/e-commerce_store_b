// The worker's system data source (data model §1.1): `sb_system`, which bypasses row-level
// security, for system jobs that act across stores. Only `apps/api/src/system/` may import it
// (dependency-cruiser: db-system-data-source-restricted); the API process never opens it.
import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { invariant } from '@sb/core';
import type { Connection } from '@sb/db';
import { createSystemDatabase, type SystemDatabase } from '@sb/db/system';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../env.ts';
import { BulkWorkerModule } from '../modules/bulk/index.ts';
import { MeilisearchEngine } from '../modules/search/infrastructure/meilisearch-engine.ts';
import { producerQueueOptions } from '../runtime/queue/job.ts';
import { S3ObjectStorage, storageSettingsOf } from '../runtime/storage/s3-object-storage.ts';
import { API_ENV, LOGGER } from '../runtime/tokens.ts';
import { OnboardingEmailProcessor, OnboardingRoundProcessor } from './onboarding.ts';
import { PartitionMaintenanceProcessor } from './partition-maintenance.ts';
import { PaymentIntegrityGauges, PaymentIntegrityProcessor } from './payment-integrity.ts';
import { PlatformMetricsProcessor } from './platform-metrics.ts';
import { RetentionProcessor } from './retention.ts';
import { StoreDeletionProcessor, type StoreRemains } from './store-deletion.ts';
import { StoreArchiveTables } from './store-archive.ts';
import { TrustSignalsProcessor } from './trust-signals.ts';
import { ReviewDecisionProcessor } from './review-emails.ts';
import { WaitlistInvitationProcessor } from './waitlist-emails.ts';
import { STORE_REMAINS, SYSTEM_DATABASE, SYSTEM_PAYMENTS_QUEUE } from './system.tokens.ts';

const SYSTEM_CONNECTION = Symbol('SYSTEM_CONNECTION');

@Injectable()
class SystemDatabaseCloser implements OnApplicationShutdown {
  readonly #connection: Connection<SystemDatabase>;

  constructor(@Inject(SYSTEM_CONNECTION) connection: Connection<SystemDatabase>) {
    this.#connection = connection;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#connection.close();
  }
}

@Injectable()
class SystemPaymentsQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(SYSTEM_PAYMENTS_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

@Module({
  imports: [BulkWorkerModule],
  providers: [
    {
      provide: SYSTEM_CONNECTION,
      inject: [API_ENV, LOGGER],
      useFactory: (env: ApiEnv, logger: Logger): Connection<SystemDatabase> => {
        invariant(
          env.SYSTEM_DATABASE_URL !== undefined,
          'The worker needs SYSTEM_DATABASE_URL, the address of the sb_system role',
        );
        return createSystemDatabase({
          url: env.SYSTEM_DATABASE_URL,
          applicationName: 'sb-worker-system',
          maxConnections: 2,
          onIdleError: (error) => {
            logger.error(
              { event: 'database.client_error', err: error },
              'An idle system database client failed',
            );
          },
        });
      },
    },
    {
      provide: SYSTEM_DATABASE,
      inject: [SYSTEM_CONNECTION],
      useFactory: (connection: Connection<SystemDatabase>): SystemDatabase => connection.db,
    },
    SystemDatabaseCloser,
    {
      provide: SYSTEM_PAYMENTS_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('payments', producerQueueOptions(env, 'sb-worker-system')),
    },
    SystemPaymentsQueueCloser,
    {
      provide: STORE_REMAINS,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): StoreRemains => {
        const engine = new MeilisearchEngine({
          url: env.MEILISEARCH_URL,
          apiKey: env.MEILISEARCH_API_KEY,
        });
        return {
          deleteFiles: async (storeId) => {
            const storage = new S3ObjectStorage(storageSettingsOf(env));
            try {
              await storage.removeUnder(`stores/${storeId}/`);
            } finally {
              storage.close();
            }
          },
          deleteSearchDocuments: (storeId) =>
            engine.removeStore(`${env.SEARCH_INDEX_PREFIX}_products`, storeId),
        };
      },
    },
    PartitionMaintenanceProcessor,
    StoreArchiveTables,
    StoreDeletionProcessor,
    PaymentIntegrityProcessor,
    PaymentIntegrityGauges,
    OnboardingEmailProcessor,
    OnboardingRoundProcessor,
    PlatformMetricsProcessor,
    RetentionProcessor,
    ReviewDecisionProcessor,
    TrustSignalsProcessor,
    WaitlistInvitationProcessor,
  ],
  exports: [
    PartitionMaintenanceProcessor,
    PaymentIntegrityProcessor,
    OnboardingEmailProcessor,
    OnboardingRoundProcessor,
    PlatformMetricsProcessor,
    RetentionProcessor,
    ReviewDecisionProcessor,
    StoreDeletionProcessor,
    TrustSignalsProcessor,
    WaitlistInvitationProcessor,
  ],
})
export class SystemWorkerModule {}
