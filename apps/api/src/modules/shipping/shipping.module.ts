import { Inject, Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { LaunchChecks, TenancyModule } from '../tenancy/index.ts';
import { DeliveryOptions } from './application/delivery-options.ts';
import { ShippingQuotes, ZoneRates } from './application/quotes.ts';
import { ShippingUseCases } from './application/shipping.ts';
import { deliveryOptionsOf } from './infrastructure/postgres-delivery-options.ts';
import { shippingRepositoryOf } from './infrastructure/postgres-shipping-repository.ts';
import { DeliveryOptionsController } from './interface/delivery-options.controller.ts';
import { ShippingController } from './interface/shipping.controller.ts';

/** The shipping module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [TenancyModule],
  controllers: [DeliveryOptionsController, ShippingController],
  providers: [
    {
      provide: ShippingUseCases,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        new ShippingUseCases({ clock, ids, shipping: shippingRepositoryOf(units) }),
    },
    {
      provide: DeliveryOptions,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        new DeliveryOptions({ clock, ids, options: deliveryOptionsOf(units) }),
    },
    {
      // What shipping a cart costs, in the open unit of work: for the checkout (P4-WP7).
      provide: ShippingQuotes,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) =>
        new ShippingQuotes(new ZoneRates(shippingRepositoryOf(units)), deliveryOptionsOf(units)),
    },
  ],
  exports: [ShippingQuotes],
})
export class ShippingModule {
  constructor(
    @Inject(LaunchChecks) checks: LaunchChecks,
    @Inject(ShippingUseCases) shipping: ShippingUseCases,
  ) {
    checks.register('shipping', ({ countryCode }) => shipping.shipsTo(countryCode));
  }
}
