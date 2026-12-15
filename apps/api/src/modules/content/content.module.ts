import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { ProvisioningSteps, TenancyModule } from '../tenancy/index.ts';
import { MenuUseCases, ShownMenus } from './application/menus.ts';
import { MENU_USE_CASES } from './content.tokens.ts';
import { OutboxMenuEvents } from './infrastructure/outbox-menu-events.ts';
import { menuRepositoryOf } from './infrastructure/postgres-menu-repository.ts';
import { MenusController } from './interface/menus.controller.ts';

/** Creates the default menus in every new store while it is provisioned (P3.6.1). */
@Injectable()
class MenuRegistrations implements OnModuleInit {
  readonly #useCases: MenuUseCases;
  readonly #units: UnitOfWork;
  readonly #steps: ProvisioningSteps;

  constructor(
    @Inject(MENU_USE_CASES) useCases: MenuUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(ProvisioningSteps) steps: ProvisioningSteps,
  ) {
    this.#useCases = useCases;
    this.#units = units;
    this.#steps = steps;
  }

  onModuleInit(): void {
    this.#steps.register({
      key: 'default-menus',
      run: (store) =>
        this.#units.run(
          { storeId: store.id, actor: { kind: 'system', task: 'provisioning' } },
          () => this.#useCases.provisionDefaults(),
        ),
    });
  }
}

/** The content module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [TenancyModule],
  controllers: [MenusController],
  providers: [
    {
      provide: MENU_USE_CASES,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork): MenuUseCases =>
        new MenuUseCases({
          clock,
          ids,
          menus: menuRepositoryOf(units),
          events: new OutboxMenuEvents(units),
        }),
    },
    {
      // Menus as shoppers see them (P3-WP6), for the Storefront API.
      provide: ShownMenus,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => new ShownMenus(menuRepositoryOf(units)),
    },
    MenuRegistrations,
  ],
  exports: [ShownMenus],
})
export class ContentModule {}
