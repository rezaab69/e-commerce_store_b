import { randomBytes } from 'node:crypto';

import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { parseKeyRing } from '@sb/contracts/signed-token';
import { type Clock, type IdGenerator, isCurrencyCode, type Uuid } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import type { CacheInvalidationBus } from '../../runtime/cache/cache-invalidation.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { oncePerMinute } from '../../runtime/logging/throttled-report.ts';
import { EveryStoreProcessor } from '../../runtime/queue/every-store.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { S3ObjectStorage, storageSettingsOf } from '../../runtime/storage/s3-object-storage.ts';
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
import { AppsModule } from '../apps/index.ts';
import { BillingModule } from '../billing/index.ts';
import {
  CatalogModule,
  CatalogVariants,
  CatalogWorkerModule,
  StorefrontCatalog,
} from '../catalog/index.ts';
import { DomainDirectory, DomainsModule } from '../domains/index.ts';
import {
  InventoryAvailability,
  InventoryModule,
  InventoryWorkerModule,
} from '../inventory/index.ts';
import { MediaAccess, MediaModule, MediaWorkerModule, storefrontImageOf } from '../media/index.ts';
import { Metafields, MetafieldsModule } from '../metafields/index.ts';
import { Reviews, ReviewsModule } from '../reviews/index.ts';
import { ProductFiltering, SearchModule } from '../search/index.ts';
import { StoreDirectory, TenancyModule, TenancyWorkerModule } from '../tenancy/index.ts';
import { PreviewLinks, ThemesModule } from '../themes/index.ts';
import { ContentModule, ShownContent, ShownMenus } from '../content/index.ts';
import { StorefrontAdmission } from './application/admission.ts';
import type { StoreLookup } from './application/ports.ts';
import { MakeProductFeeds, ProductFeeds } from './application/product-feeds.ts';
import { PublishableKeys } from './application/publishable-keys.ts';
import { StorefrontMenus } from './application/storefront-menus.ts';
import { StorefrontReads } from './application/storefront-reads.ts';
import {
  productFeedsJob,
  productFeedsScheduleJob,
  requestFeeds,
} from './infrastructure/feed-jobs.ts';
import { CachedKeyLookup } from './infrastructure/key-cache.ts';
import { NoCdn } from './infrastructure/no-cdn.ts';
import { productFeedsOf } from './infrastructure/postgres-product-feeds.ts';
import { ValkeyTagInvalidator } from './infrastructure/valkey-tag-invalidator.ts';
import {
  findPublishableKey,
  PostgresPublishableKeys,
} from './infrastructure/postgres-publishable-keys.ts';
import { CacheInvalidationProcessor } from './interface/cache-invalidation.processor.ts';
import { CacheInvalidationSubscriber } from './interface/cache-invalidation.subscriber.ts';
import { ProductFeedsController } from './interface/product-feeds.controller.ts';
import { ProductFeedsProcessor } from './interface/product-feeds.processor.ts';
import { PublishableKeysController } from './interface/publishable-keys.controller.ts';
import { CredentialStorefrontAccess } from './interface/storefront-access.ts';
import { StorefrontContentController } from './interface/storefront-content.controller.ts';
import { StorefrontDoorController } from './interface/storefront-door.controller.ts';
import { StorefrontController } from './interface/storefront.controller.ts';
import {
  FEED_QUEUE,
  FEED_STORAGE,
  PRODUCT_FEEDS_SCHEDULE,
  STOREFRONT_CACHE_QUEUE,
  STOREFRONT_KEYS,
} from './storefront.tokens.ts';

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

/** As long as a channel may take to come for the file it was led to. */
const FEED_URL_SECONDS = 10 * 60;

/** What product feeds need in either process: the queue that makes them, and their files. */
const feedProviders = (connectionName: string) => [
  {
    provide: FEED_QUEUE,
    inject: [API_ENV],
    useFactory: (env: ApiEnv): Queue =>
      new Queue('bulk', producerQueueOptions(env, connectionName)),
  },
  {
    provide: FEED_STORAGE,
    inject: [API_ENV],
    useFactory: (env: ApiEnv) => new S3ObjectStorage(storageSettingsOf(env)),
  },
  FeedResources,
];

@Injectable()
class FeedResources implements OnApplicationShutdown {
  readonly #queue: Queue;
  readonly #storage: S3ObjectStorage;

  constructor(@Inject(FEED_QUEUE) queue: Queue, @Inject(FEED_STORAGE) storage: S3ObjectStorage) {
    this.#queue = queue;
    this.#storage = storage;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
    this.#storage.close();
  }
}

/** The storefront module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [
    AppsModule,
    BillingModule,
    TenancyModule,
    DomainsModule,
    CatalogModule,
    InventoryModule,
    MediaModule,
    ThemesModule,
    ContentModule,
    MetafieldsModule,
    ReviewsModule,
    SearchModule,
  ],
  controllers: [
    StorefrontController,
    StorefrontContentController,
    StorefrontDoorController,
    PublishableKeysController,
    ProductFeedsController,
  ],
  providers: [
    ...feedProviders('sb-api-feeds'),
    {
      provide: ProductFeeds,
      inject: [CLOCK, UnitOfWork, FEED_QUEUE, FEED_STORAGE, LOGGER],
      useFactory: (
        clock: Clock,
        units: UnitOfWork,
        queue: Queue,
        storage: S3ObjectStorage,
        logger: Logger,
      ) =>
        new ProductFeeds({
          clock,
          feeds: productFeedsOf(units),
          files: {
            readUrl: (key) => storage.downloadUrl(key, 'products.xml', FEED_URL_SECONDS),
          },
          request: requestFeeds(queue, units, (error) => {
            logger.warn(
              { event: 'storefront.feeds_not_queued', err: error },
              'Product feeds could not be queued; the hourly job makes them',
            );
          }),
        }),
    },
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
        Metafields,
        Reviews,
        ProductFiltering,
        CLOCK,
        LOGGER,
      ],
      useFactory: (
        units: UnitOfWork,
        catalog: StorefrontCatalog,
        availability: InventoryAvailability,
        media: MediaAccess,
        metafields: Metafields,
        reviews: Reviews,
        filtering: ProductFiltering,
        clock: Clock,
        logger: Logger,
      ) =>
        new StorefrontReads({
          inStore: (context, fn) => units.run(context, fn),
          catalog,
          availability,
          media,
          metafields,
          reviews,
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
  imports: [
    CatalogWorkerModule,
    DomainsModule,
    InventoryWorkerModule,
    MediaWorkerModule,
    TenancyWorkerModule,
  ],
  providers: [
    ...feedProviders('sb-worker-feeds'),
    {
      provide: MakeProductFeeds,
      inject: [
        API_ENV,
        CLOCK,
        ID_GENERATOR,
        UnitOfWork,
        FEED_STORAGE,
        StoreDirectory,
        DomainDirectory,
        StorefrontCatalog,
        InventoryAvailability,
        MediaAccess,
        ERROR_REPORTER,
        LOGGER,
      ],
      useFactory: (
        env: ApiEnv,
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        storage: S3ObjectStorage,
        stores: StoreDirectory,
        domains: DomainDirectory,
        catalog: StorefrontCatalog,
        availability: InventoryAvailability,
        media: MediaAccess,
        errors: ErrorReporter,
        logger: Logger,
      ) =>
        new MakeProductFeeds({
          clock,
          ids,
          feeds: productFeedsOf(units),
          files: {
            writer: (key) => storage.writer(key, 'application/xml; charset=utf-8'),
            remove: (keys) => storage.remove(keys),
            readUrl: (key) => storage.downloadUrl(key, 'products.xml', FEED_URL_SECONDS),
          },
          shop: async (storeId) => {
            const store = await storeLookup(stores, domains).profile(storeId);
            if (store === null || !isCurrencyCode(store.currencyCode)) return null;
            return {
              name: store.name,
              origin: env.STOREFRONT_URL.replace('{domain}', store.primaryDomain),
              currency: store.currencyCode,
            };
          },
          products: (after, limit) => catalog.feedProducts(after, limit),
          forSale: (variantIds) => availability.forSale(variantIds),
          images: async (ids) => {
            const views = await media.views(ids);
            return new Map(
              ids.flatMap((id): (readonly [Uuid, string])[] => {
                const image = storefrontImageOf(views.get(id) ?? null);
                return image === null ? [] : [[id, image.url]];
              }),
            );
          },
          onFailure: (error, channel) => {
            logger.warn(
              { event: 'storefront.feed_failed', channel, err: error },
              'A product feed could not be made; the one before is served on',
            );
            errors.report(error);
          },
        }),
    },
    ProductFeedsProcessor,
    {
      provide: PRODUCT_FEEDS_SCHEDULE,
      inject: [StoreDirectory, FEED_QUEUE, CLOCK],
      useFactory: (stores: StoreDirectory, queue: Queue, clock: Clock) =>
        new EveryStoreProcessor(productFeedsScheduleJob, productFeedsJob, 'hour', {
          stores: stores.inService,
          queue,
          clock,
        }),
    },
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
  exports: [
    CacheInvalidationSubscriber,
    CacheInvalidationProcessor,
    PRODUCT_FEEDS_SCHEDULE,
    ProductFeedsProcessor,
  ],
})
export class StorefrontWorkerModule {}
