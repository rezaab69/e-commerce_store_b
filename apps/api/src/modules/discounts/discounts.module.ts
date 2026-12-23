import { Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { CatalogModule, CatalogProducts, CatalogWorkerModule } from '../catalog/index.ts';
import { TenancyModule } from '../tenancy/index.ts';
import { DiscountUseCases } from './application/discounts.ts';
import type { DiscountDependencies } from './application/ports.ts';
import { CartDiscounts, DiscountRedemptions } from './application/redeeming.ts';
import { discountRepositoryOf } from './infrastructure/postgres-discount-repository.ts';
import { DiscountsController } from './interface/discounts.controller.ts';

const inject = [CLOCK, ID_GENERATOR, UnitOfWork, CatalogProducts];

function dependencies(
  clock: Clock,
  ids: IdGenerator,
  units: UnitOfWork,
  catalog: CatalogProducts,
): DiscountDependencies {
  return { clock, ids, discounts: discountRepositoryOf(units), catalog };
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
  imports: [CatalogModule, TenancyModule],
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
    redemptionsProvider,
  ],
  exports: [CartDiscounts, DiscountRedemptions],
})
export class DiscountsModule {}

/** The discounts module of the worker, where payments whose shopper never returned complete. */
@Module({
  imports: [CatalogWorkerModule],
  providers: [redemptionsProvider],
  exports: [DiscountRedemptions],
})
export class DiscountsWorkerModule {}
