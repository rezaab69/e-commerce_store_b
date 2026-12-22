import { Module } from '@nestjs/common';
import { type Clock, type IdGenerator, invariant } from '@sb/core';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { GetTaxSettings, StoreDirectory, TenancyModule } from '../tenancy/index.ts';
import type { TaxStore } from './application/ports.ts';
import { TaxRateUseCases } from './application/tax-rates.ts';
import { StoreTaxes, TableTaxRates } from './application/taxes.ts';
import { storePlace } from './domain/tax-rates.ts';
import { taxRateRepositoryOf } from './infrastructure/postgres-tax-rate-repository.ts';
import { TaxRatesController } from './interface/tax-rates.controller.ts';

/** The tax module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [TenancyModule],
  controllers: [TaxRatesController],
  providers: [
    {
      provide: TaxRateUseCases,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        new TaxRateUseCases({ clock, ids, rates: taxRateRepositoryOf(units) }),
    },
    {
      // How a sale is taxed, in the open unit of work: for the cart and the checkout.
      provide: StoreTaxes,
      inject: [UnitOfWork, GetTaxSettings, StoreDirectory],
      useFactory: (units: UnitOfWork, settings: GetTaxSettings, stores: StoreDirectory) => {
        const store: TaxStore = {
          settings: async () => {
            const { pricesIncludeTax, taxShipping } = await settings.execute();
            return { pricesIncludeTax, taxShipping };
          },
          place: async () => {
            const profile = await stores.publicStore(units.scope.context.storeId);
            invariant(profile !== null, 'The store of the unit of work has a profile');
            return storePlace(profile.countryCode, await settings.storeRegion());
          },
        };
        return new StoreTaxes(store, new TableTaxRates(taxRateRepositoryOf(units)));
      },
    },
  ],
  exports: [StoreTaxes],
})
export class TaxModule {}
