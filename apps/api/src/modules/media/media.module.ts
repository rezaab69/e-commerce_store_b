import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CLOCK, ERROR_REPORTER, ID_GENERATOR, LOGGER } from '../../runtime/tokens.ts';
import { TenancyWorkerModule } from '../tenancy/index.ts';
import type { MediaDependencies, MediaReferences } from './application/ports.ts';
import { createMediaUseCases, type MediaUseCases } from './application/use-cases.ts';
import { DomPurifySvgSanitizer } from './infrastructure/dompurify-svg-sanitizer.ts';
import { ImageSizeProbe } from './infrastructure/image-size-probe.ts';
import { ImgproxyImageTransformer } from './infrastructure/imgproxy-image-transformer.ts';
import { QueuedInspectionRequests } from './infrastructure/media-jobs.ts';
import { mediaRepositoryOf } from './infrastructure/postgres-media-repository.ts';
import { S3ObjectStorage } from './infrastructure/s3-object-storage.ts';
import {
  MediaCleanupProcessor,
  MediaCleanupScheduleProcessor,
  MediaInspectionProcessor,
} from './interface/media-jobs.processor.ts';
import { MediaController } from './interface/media.controller.ts';
import { MEDIA_QUEUE, MEDIA_USE_CASES } from './media.tokens.ts';

const MEDIA_STORAGE = Symbol('MEDIA_STORAGE');

/**
 * Nothing refers to media yet: products (P2-WP2), collections and themes will answer how often
 * they show a file, so that deleting it asks for confirmation.
 */
const NO_REFERENCES: MediaReferences = { usesOf: () => Promise.resolve(0) };

function storageOf(env: ApiEnv): S3ObjectStorage {
  return new S3ObjectStorage({
    endpoint: env.STORAGE_ENDPOINT,
    publicEndpoint: env.STORAGE_PUBLIC_ENDPOINT ?? env.STORAGE_ENDPOINT,
    region: env.STORAGE_REGION,
    bucket: env.STORAGE_BUCKET,
    accessKeyId: env.STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
    forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
  });
}

/** The media queue's producer, under a connection name of the process. */
function queueProvider(connectionName: string) {
  return {
    provide: MEDIA_QUEUE,
    inject: [API_ENV],
    useFactory: (env: ApiEnv): Queue =>
      new Queue('media', producerQueueOptions(env, connectionName)),
  };
}

const storageProvider = {
  provide: MEDIA_STORAGE,
  inject: [API_ENV],
  useFactory: storageOf,
};

const useCasesProvider = {
  provide: MEDIA_USE_CASES,
  inject: [
    API_ENV,
    CLOCK,
    ID_GENERATOR,
    UnitOfWork,
    MEDIA_STORAGE,
    MEDIA_QUEUE,
    LOGGER,
    ERROR_REPORTER,
  ],
  useFactory: (
    env: ApiEnv,
    clock: Clock,
    ids: IdGenerator,
    units: UnitOfWork,
    storage: S3ObjectStorage,
    queue: Queue,
    logger: Logger,
    errors: ErrorReporter,
  ): MediaUseCases => {
    const deps: MediaDependencies = {
      clock,
      ids,
      media: mediaRepositoryOf(units),
      storage,
      images: new ImgproxyImageTransformer({
        baseUrl: env.IMGPROXY_URL,
        key: env.IMGPROXY_KEY,
        salt: env.IMGPROXY_SALT,
        bucket: env.STORAGE_BUCKET,
      }),
      probe: new ImageSizeProbe(),
      sanitizer: new DomPurifySvgSanitizer(),
      references: NO_REFERENCES,
      inspections: new QueuedInspectionRequests(queue, units, (error) => {
        logger.error(
          { event: 'media.inspection_not_queued', err: error },
          'A media inspection could not be queued; the nightly cleanup asks again',
        );
        errors.report(error);
      }),
    };
    return createMediaUseCases(deps);
  },
};

@Injectable()
class MediaResources implements OnApplicationShutdown {
  readonly #queue: Queue;
  readonly #storage: S3ObjectStorage;

  constructor(@Inject(MEDIA_QUEUE) queue: Queue, @Inject(MEDIA_STORAGE) storage: S3ObjectStorage) {
    this.#queue = queue;
    this.#storage = storage;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
    this.#storage.close();
  }
}

/** The media module of the HTTP process; its responsibility is its row in system architecture §6.1. */
@Module({
  controllers: [MediaController],
  providers: [queueProvider('sb-api-media'), storageProvider, useCasesProvider, MediaResources],
})
export class MediaModule {}

/** The media module of the worker: inspection, and the nightly cleanup of every store. */
@Module({
  imports: [TenancyWorkerModule],
  providers: [
    queueProvider('sb-worker-media'),
    storageProvider,
    useCasesProvider,
    MediaResources,
    MediaInspectionProcessor,
    MediaCleanupProcessor,
    MediaCleanupScheduleProcessor,
  ],
  exports: [MediaInspectionProcessor, MediaCleanupProcessor, MediaCleanupScheduleProcessor],
})
export class MediaWorkerModule {}
