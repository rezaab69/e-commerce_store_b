import { randomBytes } from 'node:crypto';

import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { parseKeyRing } from '@sb/contracts/signed-token';
import type { Clock, IdGenerator } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import type { CacheInvalidationBus } from '../../runtime/cache/cache-invalidation.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { oncePerMinute } from '../../runtime/logging/throttled-report.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import {
  API_ENV,
  CACHE_INVALIDATION,
  CLOCK,
  DATABASE,
  ERROR_REPORTER,
  ID_GENERATOR,
  LOGGER,
  STOREFRONT_ACCESS,
  VALKEY,
} from '../../runtime/tokens.ts';
import type { StorefrontAccess } from '../../runtime/tenant/storefront-context.ts';
import {
  CatalogModule,
  CatalogVariants,
  CatalogWorkerModule,
  StorefrontCatalog,
} from '../catalog/index.ts';
import { DomainDirectory, DomainsModule } from '../domains/index.ts';
import { InventoryAvailability, InventoryModule } from '../inventory/index.ts';
import { MediaAccess, MediaModule } from '../media/index.ts';
import { ProductFiltering, SearchModule } from '../search/index.ts';
import { StoreDirectory, TenancyModule } from '../tenancy/index.ts';
import { PreviewLinks, ThemesModule } from '../themes/index.ts';
import { ContentModule, ShownContent, ShownMenus } from '../content/index.ts';
import { StorefrontAdmission } from './application/admission.ts';
import type { StoreLookup } from './application/ports.ts';
import { PublishableKeys } from './application/publishable-keys.ts';
import { StorefrontMenus } from './application/storefront-menus.ts';
import { StorefrontReads } from './application/storefront-reads.ts';
import { CachedKeyLookup } from './infrastructure/key-cache.ts';
import { NoCdn } from './infrastructure/no-cdn.ts';
import { ValkeyTagInvalidator } from './infrastructure/valkey-tag-invalidator.ts';
import {
  findPublishableKey,
  PostgresPublishableKeys,
} from './infrastructure/postgres-publishable-keys.ts';
import { CacheInvalidationProcessor } from './interface/cache-invalidation.processor.ts';
import { CacheInvalidationSubscriber } from './interface/cache-invalidation.subscriber.ts';
import { PublishableKeysController } from './interface/publishable-keys.controller.ts';
import { CredentialStorefrontAccess } from './interface/storefront-access.ts';
import { StorefrontContentController } from './interface/storefront-content.controller.ts';
import { StorefrontDoorController } from './interface/storefront-door.controller.ts';
import { StorefrontController } from './interface/storefront.controller.ts';
import { STOREFRONT_CACHE_QUEUE, STOREFRONT_KEYS } from './storefront.tokens.ts';

/** 192 random bits: too many to guess, though a key is no secret. */
function createKey(): string {
  return `pk_${randomBytes(24).toString('base64url')}`;
}

/** The store and its hostname, from the modules that keep them. */
function storeLookup(stores: StoreDirectory, domains: DomainDirectory): StoreLookup {
  return {
    storeAt: (hostname) => domains.storeAt(hostname),
    profile: async (storeId) => {
      const [store, primaryDomain] = await Promise.all([
        stores.publicStore(storeId),
        domains.primaryHostname(storeId),
      ]);
      return store === null || primaryDomain === null ? null : { ...store, primaryDomain };
    },
  };
}

/** The storefront module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [
    TenancyModule,
    DomainsModule,
    CatalogModule,
    InventoryModule,
    MediaModule,
    ThemesModule,
    ContentModule,
    SearchModule,
  ],
  controllers: [
    StorefrontController,
    StorefrontContentController,
    StorefrontDoorController,
    PublishableKeysController,
  ],
  providers: [
    {
      provide: CachedKeyLookup,
      inject: [DATABASE, CLOCK, CACHE_INVALIDATION],
      useFactory: (db: RuntimeDatabase, clock: Clock, invalidation: CacheInvalidationBus) =>
        new CachedKeyLookup((key) => findPublishableKey(db, key), clock, invalidation),
    },
    {
      provide: STOREFRONT_KEYS,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, CachedKeyLookup],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork, cached: CachedKeyLookup) =>
        new PublishableKeys({
          clock,
          ids,
          keys: new PostgresPublishableKeys(units),
          createKey,
          forget: (key) => units.afterCommit(() => cached.forget(key)),
        }),
    },
    {
      // Admits the requests of the Storefront API (runtime/http/endpoint.ts).
      provide: STOREFRONT_ACCESS,
      inject: [
        API_ENV,
        CLOCK,
        StoreDirectory,
        DomainDirectory,
        CachedKeyLookup,
        UnitOfWork,
        PreviewLinks,
      ],
      useFactory: (
        env: ApiEnv,
        clock: Clock,
        stores: StoreDirectory,
        domains: DomainDirectory,
        keys: CachedKeyLookup,
        units: UnitOfWork,
        links: PreviewLinks,
      ): StorefrontAccess =>
        new CredentialStorefrontAccess(
          new StorefrontAdmission({
            clock,
            stores: storeLookup(stores, domains),
            keys,
            serviceKeys: parseKeyRing(env.STOREFRONT_SERVICE_KEYS),
            previewKeys: parseKeyRing(env.PREVIEW_TOKEN_KEYS),
            sharedPreview: (storeId, token) =>
              units.run({ storeId, actor: { kind: 'system', task: 'preview-link' } }, () =>
                links.themeOf(token),
              ),
          }),
        ),
    },
    {
      provide: StorefrontReads,
      inject: [
        UnitOfWork,
        StorefrontCatalog,
        InventoryAvailability,
        MediaAccess,
        ProductFiltering,
        CLOCK,
        LOGGER,
      ],
      useFactory: (
        units: UnitOfWork,
        catalog: StorefrontCatalog,
        availability: InventoryAvailability,
        media: MediaAccess,
        filtering: ProductFiltering,
        clock: Clock,
        logger: Logger,
      ) =>
        new StorefrontReads({
          inStore: (context, fn) => units.run(context, fn),
          catalog,
          availability,
          media,
          filtering,
          onEngineFailure: oncePerMinute(clock, (error) => {
            logger.warn(
              { event: 'storefront.search_engine_unavailable', err: error },
              'The search engine did not answer: collections are served without filters',
            );
          }),
        }),
    },
    {
      provide: StorefrontMenus,
      inject: [UnitOfWork, ShownMenus, StorefrontCatalog, ShownContent],
      useFactory: (
        units: UnitOfWork,
        menus: ShownMenus,
        catalog: StorefrontCatalog,
        content: ShownContent,
      ) =>
        new StorefrontMenus({
          inStore: (context, fn) => units.run(context, fn),
          menus,
          catalog,
          content,
        }),
    },
  ],
  exports: [STOREFRONT_ACCESS],
})
export class StorefrontModule {}

@Injectable()
class StorefrontWorkerResources implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(STOREFRONT_CACHE_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/**
 * The storefront module of the worker (storefront §8; P3.9.3): the invalidation worker, which turns
 * events into tags, marks them in the shared cache and purges the CDN.
 */
@Module({
  imports: [CatalogWorkerModule],
  providers: [
    {
      provide: STOREFRONT_CACHE_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('storefront-cache', producerQueueOptions(env, 'sb-worker-storefront')),
    },
    StorefrontWorkerResources,
    {
      provide: CacheInvalidationSubscriber,
      inject: [CatalogVariants, UnitOfWork, STOREFRONT_CACHE_QUEUE, LOGGER, ERROR_REPORTER],
      useFactory: (
        variants: CatalogVariants,
        units: UnitOfWork,
        queue: Queue,
        logger: Logger,
        errors: ErrorReporter,
      ): CacheInvalidationSubscriber =>
        new CacheInvalidationSubscriber(variants, units, queue, (error) => {
          logger.warn(
            { event: 'storefront.invalidation_not_queued', err: error },
            'A cache invalidation could not be queued; cached answers expire within five minutes',
          );
          errors.report(error);
        }),
    },
    {
      provide: CacheInvalidationProcessor,
      inject: [VALKEY],
      useFactory: (valkey: Redis): CacheInvalidationProcessor =>
        new CacheInvalidationProcessor(new ValkeyTagInvalidator(valkey), new NoCdn()),
    },
  ],
  exports: [CacheInvalidationSubscriber, CacheInvalidationProcessor],
})
export class StorefrontWorkerModule {}
