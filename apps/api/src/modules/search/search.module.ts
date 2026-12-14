import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Clock } from '@sb/core';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CLOCK, ERROR_REPORTER, LOGGER, VALKEY } from '../../runtime/tokens.ts';
import { CatalogProducts, CatalogWorkerModule } from '../catalog/index.ts';
import { InventoryAvailability, InventoryWorkerModule } from '../inventory/index.ts';
import { MediaAccess, MediaWorkerModule } from '../media/index.ts';
import { TenancyWorkerModule } from '../tenancy/index.ts';
import { ProductFiltering } from './application/product-filtering.ts';
import { ProductIndexing } from './application/indexing.ts';
import type { SyncRequests } from './application/ports.ts';
import { MeilisearchEngine } from './infrastructure/meilisearch-engine.ts';
import { indexQueueOf } from './infrastructure/postgres-index-queue.ts';
import { QueuedSyncRequests, ValkeyReindexTarget } from './infrastructure/search-jobs.ts';
import { ProductIndexSubscriber } from './interface/product-index.subscriber.ts';
import {
  SearchCheckProcessor,
  SearchConsistencyScheduleProcessor,
  SearchReindexAllProcessor,
  SearchReindexBuildProcessor,
  SearchReindexStoreProcessor,
  SearchSyncProcessor,
} from './interface/search-jobs.processor.ts';
import { SEARCH_INDEXING, SEARCH_QUEUE, SEARCH_SYNCS } from './search.tokens.ts';

/** How long a shopper's page waits for the engine before it is answered without it. */
const READ_TIMEOUT_MS = 2_000;

/**
 * The search module of the HTTP process; its responsibility is its row in system architecture
 * §6.1. It answers filtered collection pages from the index the worker keeps.
 */
@Module({
  providers: [
    {
      provide: ProductFiltering,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): ProductFiltering =>
        new ProductFiltering(
          new MeilisearchEngine({
            url: env.MEILISEARCH_URL,
            apiKey: env.MEILISEARCH_API_KEY,
            timeoutMs: READ_TIMEOUT_MS,
          }),
          `${env.SEARCH_INDEX_PREFIX}_products`,
        ),
    },
  ],
  exports: [ProductFiltering],
})
export class SearchModule {}

@Injectable()
class SearchResources implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(SEARCH_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/**
 * The search module of the worker (system architecture §11): the subscriber that queues changes,
 * and the `search-index` queue's syncs, reindexes and consistency checks.
 */
@Module({
  imports: [TenancyWorkerModule, CatalogWorkerModule, InventoryWorkerModule, MediaWorkerModule],
  providers: [
    {
      provide: SEARCH_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('search-index', producerQueueOptions(env, 'sb-worker-search')),
    },
    {
      provide: SEARCH_SYNCS,
      inject: [SEARCH_QUEUE],
      useFactory: (queue: Queue): SyncRequests => new QueuedSyncRequests(queue),
    },
    {
      provide: SEARCH_INDEXING,
      inject: [
        API_ENV,
        CLOCK,
        VALKEY,
        UnitOfWork,
        SEARCH_SYNCS,
        CatalogProducts,
        InventoryAvailability,
        MediaAccess,
      ],
      useFactory: (
        env: ApiEnv,
        clock: Clock,
        valkey: Redis,
        units: UnitOfWork,
        syncs: SyncRequests,
        catalog: CatalogProducts,
        availability: InventoryAvailability,
        images: MediaAccess,
      ): ProductIndexing => {
        const productIndex = `${env.SEARCH_INDEX_PREFIX}_products`;
        return new ProductIndexing({
          clock,
          engine: new MeilisearchEngine({
            url: env.MEILISEARCH_URL,
            apiKey: env.MEILISEARCH_API_KEY,
          }),
          queue: indexQueueOf(units),
          catalog,
          availability,
          images,
          target: new ValkeyReindexTarget(valkey, productIndex),
          syncs,
          productIndex,
        });
      },
    },
    {
      provide: ProductIndexSubscriber,
      inject: [SEARCH_INDEXING, UnitOfWork, SEARCH_SYNCS, LOGGER, ERROR_REPORTER],
      useFactory: (
        indexing: ProductIndexing,
        units: UnitOfWork,
        syncs: SyncRequests,
        logger: Logger,
        errors: ErrorReporter,
      ): ProductIndexSubscriber =>
        new ProductIndexSubscriber(indexing, units, syncs, (error) => {
          logger.warn(
            { event: 'search.sync_not_queued', err: error },
            'A search sync could not be queued; the hourly check asks again',
          );
          errors.report(error);
        }),
    },
    {
      provide: SearchCheckProcessor,
      inject: [SEARCH_INDEXING, SEARCH_QUEUE, CLOCK, LOGGER, UnitOfWork],
      useFactory: (
        indexing: ProductIndexing,
        queue: Queue,
        clock: Clock,
        logger: Logger,
        units: UnitOfWork,
      ): SearchCheckProcessor => new SearchCheckProcessor(indexing, queue, clock, logger, units),
    },
    SearchResources,
    SearchSyncProcessor,
    SearchReindexStoreProcessor,
    SearchReindexAllProcessor,
    SearchReindexBuildProcessor,
    SearchConsistencyScheduleProcessor,
  ],
  exports: [
    ProductIndexSubscriber,
    SearchSyncProcessor,
    SearchReindexStoreProcessor,
    SearchReindexAllProcessor,
    SearchReindexBuildProcessor,
    SearchCheckProcessor,
    SearchConsistencyScheduleProcessor,
  ],
})
export class SearchWorkerModule {}
