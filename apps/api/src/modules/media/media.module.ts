import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { API_ENV, CLOCK, ERROR_REPORTER, ID_GENERATOR, LOGGER } from '../../runtime/tokens.ts';
import { BillingModule, EntitlementsService, UsageMeters } from '../billing/index.ts';
import { TenancyWorkerModule } from '../tenancy/index.ts';
import { MediaImports } from './application/imports.ts';
import { MediaAccess } from './application/media-access.ts';
import type { MediaDependencies } from './application/ports.ts';
import { MediaReferenceRegistry } from './application/references.ts';
import { createMediaUseCases, type MediaUseCases } from './application/use-cases.ts';
import { DomPurifySvgSanitizer } from './infrastructure/dompurify-svg-sanitizer.ts';
import { ImageSizeProbe } from './infrastructure/image-size-probe.ts';
import { ImgproxyColorSampler } from './infrastructure/imgproxy-color-sampler.ts';
import { ImgproxyImageTransformer } from './infrastructure/imgproxy-image-transformer.ts';
import { QueuedInspectionRequests } from './infrastructure/media-jobs.ts';
import { mediaRepositoryOf } from './infrastructure/postgres-media-repository.ts';
import { S3ObjectStorage, storageSettingsOf } from '../../runtime/storage/s3-object-storage.ts';
import {
  MediaCleanupProcessor,
  MediaCleanupScheduleProcessor,
  MediaInspectionProcessor,
} from './interface/media-jobs.processor.ts';
import { MediaController } from './interface/media.controller.ts';
import { MEDIA_QUEUE, MEDIA_USE_CASES } from './media.tokens.ts';

const MEDIA_STORAGE = Symbol('MEDIA_STORAGE');

function storageOf(env: ApiEnv): S3ObjectStorage {
  return new S3ObjectStorage(storageSettingsOf(env));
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
    MediaReferenceRegistry,
    EntitlementsService,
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
    references: MediaReferenceRegistry,
    entitlements: EntitlementsService,
  ): MediaUseCases => {
    const images = new ImgproxyImageTransformer({
      baseUrl: env.IMGPROXY_URL,
      key: env.IMGPROXY_KEY,
      salt: env.IMGPROXY_SALT,
      bucket: env.STORAGE_BUCKET,
    });
    const deps: MediaDependencies = {
      limits: {
        allowsMore: (storeId, used, adding) =>
          entitlements.assertWithinLimit(storeId, 'storage.max_bytes', used, adding),
      },
      clock,
      ids,
      media: mediaRepositoryOf(units),
      storage,
      images,
      colors: new ImgproxyColorSampler(images, {
        onFailure: (error) => {
          logger.warn(
            { event: 'media.color_not_sampled', err: error },
            'The image service did not tell an image’s color; it shows without a placeholder',
          );
        },
      }),
      probe: new ImageSizeProbe(),
      sanitizer: new DomPurifySvgSanitizer(),
      references,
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

/**
 * Modules that show media register how they use it (`MediaReferenceRegistry.register`), so that
 * deleting media in use asks for confirmation and then releases it.
 */
const referencesProvider = {
  provide: MediaReferenceRegistry,
  useFactory: (): MediaReferenceRegistry => new MediaReferenceRegistry(),
};

const accessProvider = {
  provide: MediaAccess,
  inject: [MEDIA_USE_CASES],
  useFactory: (useCases: MediaUseCases): MediaAccess => useCases.access,
};

const importsProvider = {
  provide: MediaImports,
  inject: [MEDIA_USE_CASES],
  useFactory: (useCases: MediaUseCases): MediaImports => useCases.imports,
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

/**
 * The media module of the HTTP process; its responsibility is its row in system architecture §6.1.
 * Other modules use media through `MediaAccess` and register their uses with
 * `MediaReferenceRegistry`.
 */
@Module({
  imports: [BillingModule],
  controllers: [MediaController],
  providers: [
    queueProvider('sb-api-media'),
    storageProvider,
    referencesProvider,
    useCasesProvider,
    accessProvider,
    MediaResources,
  ],
  exports: [MediaAccess, MediaReferenceRegistry],
})
export class MediaModule {
  constructor(@Inject(UsageMeters) meters: UsageMeters, @Inject(UnitOfWork) units: UnitOfWork) {
    const media = mediaRepositoryOf(units);
    meters.register('storage.max_bytes', () => media().usedBytes());
  }
}

/** The media module of the worker: inspection, and the nightly cleanup of every store. */
@Module({
  imports: [BillingModule, TenancyWorkerModule],
  providers: [
    queueProvider('sb-worker-media'),
    storageProvider,
    referencesProvider,
    useCasesProvider,
    accessProvider,
    importsProvider,
    MediaResources,
    MediaInspectionProcessor,
    MediaCleanupProcessor,
    MediaCleanupScheduleProcessor,
  ],
  exports: [
    MediaInspectionProcessor,
    MediaCleanupProcessor,
    MediaCleanupScheduleProcessor,
    MediaAccess,
    MediaImports,
  ],
})
export class MediaWorkerModule {}
