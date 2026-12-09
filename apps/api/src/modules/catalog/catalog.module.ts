import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { DomPurifyRichTextSanitizer } from '../../runtime/security/rich-text.ts';
import { API_ENV, CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { BillingModule, EntitlementsService } from '../billing/index.ts';
import { MediaAccess, MediaModule, MediaReferenceRegistry } from '../media/index.ts';
import { type CatalogUseCases, createCatalogUseCases } from './application/products.ts';
import { CATALOG_USE_CASES } from './catalog.tokens.ts';
import {
  EntitlementProductLimits,
  MediaLibraryImages,
  OutboxProductEvents,
} from './infrastructure/catalog-adapters.ts';
import { productRepositoryOf } from './infrastructure/postgres-product-repository.ts';
import { ProductsController } from './interface/products.controller.ts';

const useCasesProvider = {
  provide: CATALOG_USE_CASES,
  inject: [API_ENV, CLOCK, ID_GENERATOR, UnitOfWork, EntitlementsService, MediaAccess],
  useFactory: (
    env: ApiEnv,
    clock: Clock,
    ids: IdGenerator,
    units: UnitOfWork,
    entitlements: EntitlementsService,
    media: MediaAccess,
  ): CatalogUseCases =>
    createCatalogUseCases({
      clock,
      ids,
      products: productRepositoryOf(units),
      media: new MediaLibraryImages(media),
      richText: new DomPurifyRichTextSanitizer(),
      events: new OutboxProductEvents(units),
      limits: new EntitlementProductLimits(entitlements),
      maxVariants: env.CATALOG_VARIANTS_MAX,
    }),
};

/** Tells the media library where products show its images (MED-003). */
@Injectable()
class ProductMediaRegistration implements OnModuleInit {
  readonly #useCases: CatalogUseCases;
  readonly #registry: MediaReferenceRegistry;

  constructor(
    @Inject(CATALOG_USE_CASES) useCases: CatalogUseCases,
    @Inject(MediaReferenceRegistry) registry: MediaReferenceRegistry,
  ) {
    this.#useCases = useCases;
    this.#registry = registry;
  }

  onModuleInit(): void {
    this.#registry.register(this.#useCases.mediaReferences);
  }
}

/** The catalog module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [BillingModule, MediaModule],
  controllers: [ProductsController],
  providers: [useCasesProvider, ProductMediaRegistration],
})
export class CatalogModule {}
