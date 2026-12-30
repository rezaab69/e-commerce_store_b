import { Inject, Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { BillingModule, EntitlementsService } from '../billing/index.ts';
import { CatalogModule, CatalogProducts, CatalogWorkerModule } from '../catalog/index.ts';
import {
  CustomerNames,
  CustomerSegments,
  CustomersModule,
  CustomersWorkerModule,
  PersonalData,
} from '../customers/index.ts';
import { TenancyModule } from '../tenancy/index.ts';
import { DiscountUseCases } from './application/discounts.ts';
import type { DiscountDependencies } from './application/ports.ts';
import { CartDiscounts, DiscountRedemptions } from './application/redeeming.ts';
import { UniqueCodeUseCases } from './application/unique-codes.ts';
import { discountPersonalData } from './infrastructure/discount-personal-data.ts';
import { discountCodeRepositoryOf } from './infrastructure/postgres-discount-code-repository.ts';
import { discountRepositoryOf } from './infrastructure/postgres-discount-repository.ts';
import { randomText } from './infrastructure/random-text.ts';
import { DiscountsController } from './interface/discounts.controller.ts';

const inject = [
  CLOCK,
  ID_GENERATOR,
  UnitOfWork,
  CatalogProducts,
  CustomerSegments,
  CustomerNames,
  EntitlementsService,
];

function dependencies(
  clock: Clock,
  ids: IdGenerator,
  units: UnitOfWork,
  catalog: CatalogProducts,
  segments: CustomerSegments,
  names: CustomerNames,
  entitlements: EntitlementsService,
): DiscountDependencies {
  return {
    advanced: () => entitlements.assertFeature(units.context.storeId, 'discounts.automatic'),
    clock,
    ids,
    discounts: discountRepositoryOf(units),
    codes: discountCodeRepositoryOf(units),
    random: randomText,
    catalog,
    audience: {
      segmentNames: (wanted) => segments.names(wanted),
      customerNames: (wanted) => names.of(wanted),
      segmentsOf: (customerId, among) => segments.of(customerId, among),
    },
  };
}

/** Uses claimed, kept and released, in the open unit of work: for the checkout (P4-WP7). */
const redemptionsProvider = {
  provide: DiscountRedemptions,
  inject,
  useFactory: (...from: Parameters<typeof dependencies>) =>
    new DiscountRedemptions(dependencies(...from)),
};

/** The discounts module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [BillingModule, CatalogModule, CustomersModule, TenancyModule],
  controllers: [DiscountsController],
  providers: [
    {
      provide: DiscountUseCases,
      inject,
      useFactory: (...from: Parameters<typeof dependencies>) =>
        new DiscountUseCases(dependencies(...from)),
    },
    {
      // What a cart's codes do to it, in the open unit of work.
      provide: CartDiscounts,
      inject,
      useFactory: (...from: Parameters<typeof dependencies>) =>
        new CartDiscounts(dependencies(...from)),
    },
    {
      provide: UniqueCodeUseCases,
      inject,
      useFactory: (...from: Parameters<typeof dependencies>) =>
        new UniqueCodeUseCases(dependencies(...from)),
    },
    redemptionsProvider,
  ],
  exports: [CartDiscounts, DiscountRedemptions],
})
export class DiscountsModule {
  constructor(@Inject(PersonalData) data: PersonalData, @Inject(UnitOfWork) units: UnitOfWork) {
    data.register('discounts', discountPersonalData(units));
  }
}

/** The discounts module of the worker, where payments whose shopper never returned complete. */
@Module({
  imports: [BillingModule, CatalogWorkerModule, CustomersWorkerModule],
  providers: [redemptionsProvider],
  exports: [DiscountRedemptions],
})
export class DiscountsWorkerModule {}
