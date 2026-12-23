import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { type Clock, type IdGenerator, invariant, type Uuid } from '@sb/core';

import { DomPurifyRichTextSanitizer } from '../../runtime/security/rich-text.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import {
  LaunchChecks,
  ProvisioningSteps,
  StoreBusiness,
  StoreDirectory,
  TenancyModule,
} from '../tenancy/index.ts';
import { MenuUseCases, ShownMenus } from './application/menus.ts';
import { PolicyUseCases, ShownPolicies } from './application/policies.ts';
import { MENU_USE_CASES } from './content.tokens.ts';
import { POLICY_TYPES } from './domain/policies.ts';
import { OutboxMenuEvents } from './infrastructure/outbox-menu-events.ts';
import { menuRepositoryOf } from './infrastructure/postgres-menu-repository.ts';
import { outboxPolicyEvents, policyRepositoryOf } from './infrastructure/postgres-policies.ts';
import { MenusController } from './interface/menus.controller.ts';
import { PoliciesController } from './interface/policies.controller.ts';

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
  controllers: [MenusController, PoliciesController],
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
    {
      provide: PolicyUseCases,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, StoreBusiness, StoreDirectory],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        business: StoreBusiness,
        stores: StoreDirectory,
      ) =>
        new PolicyUseCases({
          clock,
          ids,
          policies: policyRepositoryOf(units),
          richText: new DomPurifyRichTextSanitizer(),
          events: outboxPolicyEvents(units),
          business: async (storeId: Uuid) => {
            const store = await stores.publicStore(storeId);
            invariant(store !== null, `Store ${storeId} is not provisioned`);
            const { legalName, contactEmail, address } = await business.current();
            const { line1, line2, postalCode, city, region } = address;
            return {
              storeName: store.name,
              locale: store.defaultLocale,
              legalName,
              contactEmail,
              address: [line1, line2, `${postalCode} ${city}`.trim(), region]
                .filter((part) => part !== '')
                .join(', '),
            };
          },
        }),
    },
    {
      // Policies as shoppers see them (P4-WP11), for the Storefront API.
      provide: ShownPolicies,
      inject: [UnitOfWork],
      useFactory: (units: UnitOfWork) => new ShownPolicies(policyRepositoryOf(units)),
    },
  ],
  exports: [ShownMenus, ShownPolicies],
})
export class ContentModule {
  constructor(
    @Inject(LaunchChecks) checks: LaunchChecks,
    @Inject(ShownPolicies) policies: ShownPolicies,
  ) {
    checks.register(
      'policies',
      async () => (await policies.types()).length === POLICY_TYPES.length,
    );
  }
}
