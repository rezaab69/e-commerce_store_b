import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { everyStoreSchedule } from '../../runtime/queue/every-store-schedule.ts';
import { DomPurifyRichTextSanitizer } from '../../runtime/security/rich-text.ts';
import { API_ENV, CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { BillingModule, EntitlementsService, UsageMeters } from '../billing/index.ts';
import { ContentModule, ContentWorkerModule, MovedAddresses } from '../content/index.ts';
import {
  MediaAccess,
  MediaModule,
  MediaReferenceRegistry,
  MediaWorkerModule,
} from '../media/index.ts';
import {
  LaunchChecks,
  StoreDirectory,
  TenancyModule,
  TenancyWorkerModule,
} from '../tenancy/index.ts';
import { CatalogTransfer } from './application/catalog-transfer.ts';
import { CollectionMembership } from './application/collection-membership.ts';
import { CollectionStockRegistry } from './application/collection-stock.ts';
import { type CollectionUseCases, createCollectionUseCases } from './application/collections.ts';
import { type CatalogUseCases, createCatalogUseCases } from './application/products.ts';
import { SampleData } from './application/sample-data.ts';
import { VariantListenerRegistry } from './application/variant-listeners.ts';
import {
  CATALOG_USE_CASES,
  COLLECTION_USE_CASES,
  PUBLISH_PRODUCTS_SCHEDULE,
} from './catalog.tokens.ts';
import {
  EntitlementProductLimits,
  MediaLibraryImages,
  OutboxCollectionEvents,
  OutboxProductEvents,
} from './infrastructure/catalog-adapters.ts';
import { publishProductsJob, publishProductsScheduleJob } from './infrastructure/catalog-jobs.ts';
import { CatalogProducts } from './infrastructure/catalog-products.ts';
import { CatalogVariants } from './infrastructure/catalog-variants.ts';
import { collectionRepositoryOf } from './infrastructure/postgres-collection-repository.ts';
import { productRepositoryOf } from './infrastructure/postgres-product-repository.ts';
import { sampleRecordsOf } from './infrastructure/postgres-sample-records.ts';
import { StorefrontCatalog } from './infrastructure/storefront-catalog.ts';
import { StockedVariantsRegistry } from './infrastructure/stocked-variants.ts';
import { CollectionMembershipSubscriber } from './interface/collection-membership.subscriber.ts';
import { CollectionsController } from './interface/collections.controller.ts';
import { ProductsController } from './interface/products.controller.ts';
import { PublishProductsProcessor } from './interface/publish-products.processor.ts';
import { SampleDataController } from './interface/sample-data.controller.ts';

const useCasesProvider = {
  provide: CATALOG_USE_CASES,
  inject: [
    API_ENV,
    CLOCK,
    ID_GENERATOR,
    UnitOfWork,
    EntitlementsService,
    MediaAccess,
    VariantListenerRegistry,
    StockedVariantsRegistry,
    MovedAddresses,
  ],
  useFactory: (
    env: ApiEnv,
    clock: Clock,
    ids: IdGenerator,
    units: UnitOfWork,
    entitlements: EntitlementsService,
    media: MediaAccess,
    variantListeners: VariantListenerRegistry,
    stocked: StockedVariantsRegistry,
    addresses: MovedAddresses,
  ): CatalogUseCases =>
    createCatalogUseCases({
      clock,
      ids,
      products: productRepositoryOf(units, stocked),
      media: new MediaLibraryImages(media),
      richText: new DomPurifyRichTextSanitizer(),
      events: new OutboxProductEvents(units),
      limits: new EntitlementProductLimits(entitlements),
      moved: (moves) => addresses.moved(moves),
      variantListeners,
      maxVariants: env.CATALOG_VARIANTS_MAX,
    }),
};

const collectionUseCasesProvider = {
  provide: COLLECTION_USE_CASES,
  inject: [CLOCK, ID_GENERATOR, UnitOfWork, MediaAccess, CollectionStockRegistry, MovedAddresses],
  useFactory: (
    clock: Clock,
    ids: IdGenerator,
    units: UnitOfWork,
    media: MediaAccess,
    stock: CollectionStockRegistry,
    addresses: MovedAddresses,
  ): CollectionUseCases =>
    createCollectionUseCases({
      clock,
      ids,
      collections: collectionRepositoryOf(units),
      media: new MediaLibraryImages(media),
      richText: new DomPurifyRichTextSanitizer(),
      events: new OutboxCollectionEvents(units),
      moved: (moves) => addresses.moved(moves),
      stock,
    }),
};

/** Modules above the catalog provide the stock of collection rules here (in the worker). */
const stockProvider = {
  provide: CollectionStockRegistry,
  useFactory: () => new CollectionStockRegistry(),
};

/** The products as other modules read them: the search index, and what a discount targets. */
const productsProvider = {
  provide: CatalogProducts,
  inject: [UnitOfWork],
  useFactory: (units: UnitOfWork) => new CatalogProducts(units),
};

/** Tells the media library where products and collections show its images (MED-003). */
@Injectable()
class CatalogMediaRegistration implements OnModuleInit {
  readonly #products: CatalogUseCases;
  readonly #collections: CollectionUseCases;
  readonly #registry: MediaReferenceRegistry;

  constructor(
    @Inject(CATALOG_USE_CASES) products: CatalogUseCases,
    @Inject(COLLECTION_USE_CASES) collections: CollectionUseCases,
    @Inject(MediaReferenceRegistry) registry: MediaReferenceRegistry,
  ) {
    this.#products = products;
    this.#collections = collections;
    this.#registry = registry;
  }

  onModuleInit(): void {
    this.#registry.register(this.#products.mediaReferences);
    this.#registry.register(this.#collections.mediaReferences);
  }
}

/** The catalog as shoppers see it, in either process (P3-WP3; feeds, P6-WP5). */
const shownCatalogProvider = {
  provide: StorefrontCatalog,
  inject: [UnitOfWork],
  useFactory: (units: UnitOfWork) => new StorefrontCatalog(units),
};

/** The catalog module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [BillingModule, ContentModule, MediaModule, TenancyModule],
  controllers: [ProductsController, SampleDataController, CollectionsController],
  providers: [
    useCasesProvider,
    collectionUseCasesProvider,
    stockProvider,
    {
      provide: SampleData,
      inject: [CATALOG_USE_CASES, COLLECTION_USE_CASES, UnitOfWork],
      useFactory: (products: CatalogUseCases, collections: CollectionUseCases, units: UnitOfWork) =>
        new SampleData({ products, collections, records: sampleRecordsOf(units) }),
    },
    CatalogMediaRegistration,
    // Modules that keep something per variant register with it (`VariantListenerRegistry.register`).
    { provide: VariantListenerRegistry, useFactory: () => new VariantListenerRegistry() },
    // Inventory provides the product list's stock filter (`StockedVariantsRegistry.provide`).
    { provide: StockedVariantsRegistry, useFactory: () => new StockedVariantsRegistry() },
    {
      provide: CatalogVariants,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => new CatalogVariants(units),
    },
    shownCatalogProvider,
    productsProvider,
  ],
  exports: [
    CatalogProducts,
    StorefrontCatalog,
    VariantListenerRegistry,
    StockedVariantsRegistry,
    CollectionStockRegistry,
    CatalogVariants,
  ],
})
export class CatalogModule {
  constructor(
    @Inject(LaunchChecks) checks: LaunchChecks,
    @Inject(CatalogProducts) products: CatalogProducts,
    @Inject(UsageMeters) meters: UsageMeters,
  ) {
    meters.register('products.max', () => products.count());
    checks.register('products', () => products.hasActive());
  }
}

/**
 * The catalog module of the worker: the matching of automated collections (CAT-005), and products
 * imported and exported by the bulk module (`CatalogTransfer`, P2-WP7), and drafts that publish
 * themselves (P6-WP8). The inventory module
 * provides the stock of variants (`CollectionStockRegistry.provide`) and hears saved variants
 * (`VariantListenerRegistry.register`).
 */
@Module({
  imports: [BillingModule, ContentWorkerModule, MediaWorkerModule, TenancyWorkerModule],
  providers: [
    useCasesProvider,
    { provide: VariantListenerRegistry, useFactory: () => new VariantListenerRegistry() },
    { provide: StockedVariantsRegistry, useFactory: () => new StockedVariantsRegistry() },
    {
      provide: CatalogTransfer,
      inject: [CATALOG_USE_CASES],
      useFactory: (useCases: CatalogUseCases) => new CatalogTransfer(useCases),
    },
    stockProvider,
    {
      provide: CollectionMembershipSubscriber,
      inject: [CLOCK, UnitOfWork, CollectionStockRegistry],
      useFactory: (
        clock: Clock,
        units: UnitOfWork,
        stock: CollectionStockRegistry,
      ): CollectionMembershipSubscriber =>
        new CollectionMembershipSubscriber(
          new CollectionMembership({
            clock,
            collections: collectionRepositoryOf(units),
            events: new OutboxCollectionEvents(units),
            stock,
          }),
        ),
    },
    {
      provide: CatalogVariants,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => new CatalogVariants(units),
    },
    shownCatalogProvider,
    productsProvider,
    PublishProductsProcessor,
    everyStoreSchedule({
      token: PUBLISH_PRODUCTS_SCHEDULE,
      stores: StoreDirectory,
      job: publishProductsScheduleJob,
      storeJob: publishProductsJob,
      period: 'tenMinutes',
    }),
  ],
  exports: [
    CollectionMembershipSubscriber,
    PUBLISH_PRODUCTS_SCHEDULE,
    PublishProductsProcessor,
    StorefrontCatalog,
    CollectionStockRegistry,
    CatalogVariants,
    CatalogProducts,
    CatalogTransfer,
    VariantListenerRegistry,
    StockedVariantsRegistry,
  ],
})
export class CatalogWorkerModule {}
