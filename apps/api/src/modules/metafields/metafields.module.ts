import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { DomPurifyRichTextSanitizer } from '../../runtime/security/rich-text.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { CatalogModule, CatalogProducts, CatalogVariants } from '../catalog/index.ts';
import { CustomerNames, CustomersModule, PersonalData } from '../customers/index.ts';
import { MediaAccess, MediaModule, MediaReferenceRegistry } from '../media/index.ts';
import { OrderLookups, OrdersModule } from '../orders/index.ts';
import { Metafields } from './application/metafields.ts';
import type { MetafieldOwner } from './domain/metafields.ts';
import { fieldPersonalData } from './infrastructure/field-personal-data.ts';
import { metafieldEvents } from './infrastructure/metafield-events.ts';
import { metafieldsOf } from './infrastructure/postgres-metafields.ts';
import { MetafieldsController } from './interface/metafields.controller.ts';

/** Images that custom fields show are media in use (MED-003). */
@Injectable()
class MetafieldImages implements OnModuleInit {
  readonly #metafields: Metafields;
  readonly #registry: MediaReferenceRegistry;

  constructor(
    @Inject(Metafields) metafields: Metafields,
    @Inject(MediaReferenceRegistry) registry: MediaReferenceRegistry,
  ) {
    this.#metafields = metafields;
    this.#registry = registry;
  }

  onModuleInit(): void {
    this.#registry.register(this.#metafields);
  }
}

/** The metafields module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [CatalogModule, CustomersModule, MediaModule, OrdersModule],
  controllers: [MetafieldsController],
  providers: [
    {
      provide: Metafields,
      inject: [
        CLOCK,
        ID_GENERATOR,
        UnitOfWork,
        MediaAccess,
        CatalogProducts,
        CatalogVariants,
        CustomerNames,
        OrderLookups,
      ],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        media: MediaAccess,
        products: CatalogProducts,
        variants: CatalogVariants,
        customers: CustomerNames,
        orders: OrderLookups,
      ) => {
        const known: Readonly<
          Record<MetafieldOwner, (id: Uuid) => Promise<{ has(id: Uuid): boolean }>>
        > = {
          product: (id) => products.liveIds([id]),
          variant: (id) => variants.settings([id], { lock: false }),
          collection: (id) => products.collectionTitles([id]),
          customer: (id) => customers.of([id]),
          order: (id) => orders.names([id]),
        };
        const richText = new DomPurifyRichTextSanitizer();
        return new Metafields({
          clock,
          ids,
          metafields: metafieldsOf(units),
          exists: async (type, id) => (await known[type](id)).has(id),
          images: {
            usable: async (imageIds) => new Set((await media.usableImages(imageIds)).keys()),
            views: (imageIds) => media.views(imageIds),
          },
          events: metafieldEvents(units),
          sanitize: (html) => richText.sanitize(html),
        });
      },
    },
    MetafieldImages,
  ],
  exports: [Metafields],
})
export class MetafieldsModule {
  constructor(@Inject(PersonalData) data: PersonalData, @Inject(UnitOfWork) units: UnitOfWork) {
    data.register('fields', fieldPersonalData(units));
  }
}
