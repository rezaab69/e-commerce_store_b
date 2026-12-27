import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { S3ObjectStorage, storageSettingsOf } from '../../runtime/storage/s3-object-storage.ts';
import { API_ENV, CLOCK, ERROR_REPORTER, ID_GENERATOR, LOGGER } from '../../runtime/tokens.ts';
import { CatalogTransfer, CatalogWorkerModule } from '../catalog/index.ts';
import { CustomersWorkerModule, CustomerTransfer } from '../customers/index.ts';
import { InventoryTransfer, InventoryWorkerModule } from '../inventory/index.ts';
import { MediaAccess, MediaImports, MediaWorkerModule } from '../media/index.ts';
import { AuditTrail, AuditWorkerModule } from '../audit/index.ts';
import { OrdersWorkerModule, OrderTransfer } from '../orders/index.ts';
import { StoreDirectory, TenancyWorkerModule } from '../tenancy/index.ts';
import {
  type BulkJobUseCases,
  createBulkJobUseCases,
  type JobDependencies,
} from './application/jobs.ts';
import { StoreArchive } from './application/archived-tables.ts';
import { createBulkUseCases, type BulkUseCases } from './application/use-cases.ts';
import { BULK_JOB_USE_CASES, BULK_QUEUE, BULK_USE_CASES } from './bulk.tokens.ts';
import {
  LibraryMedia,
  OutboundImageFetcher,
  RegistryStoreCurrency,
  StorageBulkFiles,
} from './infrastructure/bulk-adapters.ts';
import { QueuedBulkJobs } from './infrastructure/bulk-jobs.ts';
import { bulkJobRepositoryOf } from './infrastructure/postgres-bulk-repository.ts';
import {
  BulkCleanupProcessor,
  BulkCleanupScheduleProcessor,
  BulkRunProcessor,
} from './interface/bulk-jobs.processor.ts';
import { BulkController } from './interface/bulk.controller.ts';

const BULK_STORAGE = Symbol('BULK_STORAGE');
const JOB_DEPENDENCIES = Symbol('BULK_JOB_DEPENDENCIES');

function queueProvider(connectionName: string) {
  return {
    provide: BULK_QUEUE,
    inject: [API_ENV],
    useFactory: (env: ApiEnv): Queue =>
      new Queue('bulk', producerQueueOptions(env, connectionName)),
  };
}

const storageProvider = {
  provide: BULK_STORAGE,
  inject: [API_ENV],
  useFactory: (env: ApiEnv) => new S3ObjectStorage(storageSettingsOf(env)),
};

const jobDependenciesProvider = {
  provide: JOB_DEPENDENCIES,
  inject: [CLOCK, ID_GENERATOR, UnitOfWork, BULK_STORAGE, BULK_QUEUE, LOGGER, ERROR_REPORTER],
  useFactory: (
    clock: Clock,
    ids: IdGenerator,
    units: UnitOfWork,
    storage: S3ObjectStorage,
    queue: Queue,
    logger: Logger,
    errors: ErrorReporter,
  ): JobDependencies => ({
    clock,
    ids,
    jobs: bulkJobRepositoryOf(units),
    files: new StorageBulkFiles(storage),
    queue: new QueuedBulkJobs(queue, units, clock, (error) => {
      logger.error(
        { event: 'bulk.run_not_queued', err: error },
        'A bulk job could not be queued; the nightly cleanup queues it again',
      );
      errors.report(error);
    }),
  }),
};

@Injectable()
class BulkResources implements OnApplicationShutdown {
  readonly #queue: Queue;
  readonly #storage: S3ObjectStorage;

  constructor(@Inject(BULK_QUEUE) queue: Queue, @Inject(BULK_STORAGE) storage: S3ObjectStorage) {
    this.#queue = queue;
    this.#storage = storage;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
    this.#storage.close();
  }
}

/** The bulk module of the HTTP process; its responsibility is its row in system architecture §6.1. */
@Module({
  controllers: [BulkController],
  providers: [
    queueProvider('sb-api-bulk'),
    storageProvider,
    jobDependenciesProvider,
    {
      provide: BULK_JOB_USE_CASES,
      inject: [JOB_DEPENDENCIES],
      useFactory: (deps: JobDependencies): BulkJobUseCases => createBulkJobUseCases(deps),
    },
    BulkResources,
  ],
})
export class BulkModule {}

/**
 * The bulk module of the worker: it runs imports and exports through the catalog, media and
 * inventory modules, and cleans up each store's jobs every night.
 */
@Module({
  imports: [
    TenancyWorkerModule,
    MediaWorkerModule,
    CatalogWorkerModule,
    InventoryWorkerModule,
    CustomersWorkerModule,
    OrdersWorkerModule,
    AuditWorkerModule,
  ],
  providers: [
    queueProvider('sb-worker-bulk'),
    storageProvider,
    jobDependenciesProvider,
    StoreArchive,
    {
      provide: BULK_USE_CASES,
      inject: [
        JOB_DEPENDENCIES,
        CatalogTransfer,
        MediaImports,
        MediaAccess,
        InventoryTransfer,
        CustomerTransfer,
        OrderTransfer,
        AuditTrail,
        StoreDirectory,
        StoreArchive,
      ],
      useFactory: (
        deps: JobDependencies,
        catalog: CatalogTransfer,
        imports: MediaImports,
        access: MediaAccess,
        inventory: InventoryTransfer,
        customers: CustomerTransfer,
        orders: OrderTransfer,
        audit: AuditTrail,
        stores: StoreDirectory,
        archive: StoreArchive,
      ): BulkUseCases =>
        createBulkUseCases({
          ...deps,
          fetcher: new OutboundImageFetcher(),
          catalog,
          media: new LibraryMedia(imports, access),
          inventory,
          customers,
          orders,
          audit,
          currency: new RegistryStoreCurrency(stores),
          archive,
        }),
    },
    BulkResources,
    BulkRunProcessor,
    BulkCleanupProcessor,
    BulkCleanupScheduleProcessor,
  ],
  exports: [BulkRunProcessor, BulkCleanupProcessor, BulkCleanupScheduleProcessor, StoreArchive],
})
export class BulkWorkerModule {}
