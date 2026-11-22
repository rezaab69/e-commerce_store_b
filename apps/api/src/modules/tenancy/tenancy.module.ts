import { Module } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { CLOCK, DATABASE, ID_GENERATOR } from '../../runtime/tokens.ts';
import { DomainsModule, PlatformDomains } from '../domains/index.ts';
import { IdentityModule } from '../identity/index.ts';
import { createTenancyUseCases, type TenancyUseCases } from './application/use-cases.ts';
import { PostgresTenancyStore } from './infrastructure/postgres-tenancy-store.ts';
import { countersStep, settingsStep } from './infrastructure/provisioning-steps.ts';
import { AccountOrganizationHook } from './interface/account-organization.hook.ts';
import { TenancyController } from './interface/tenancy.controller.ts';
import { TENANCY_USE_CASES } from './tenancy.tokens.ts';

/** v1 runs one cell (system architecture §7.6); every store is placed in it. */
const CELL_ID = 'cell-1';

/** The tenancy module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [IdentityModule, DomainsModule],
  controllers: [TenancyController],
  providers: [
    {
      provide: TENANCY_USE_CASES,
      inject: [DATABASE, CLOCK, ID_GENERATOR, PlatformDomains, UnitOfWork],
      useFactory: (
        db: RuntimeDatabase,
        clock: Clock,
        ids: IdGenerator,
        domains: PlatformDomains,
        units: UnitOfWork,
      ): TenancyUseCases =>
        createTenancyUseCases({
          store: new PostgresTenancyStore(db, domains),
          clock,
          ids,
          provisioning: [settingsStep(units, clock), countersStep(units)],
          cellId: CELL_ID,
        }),
    },
    AccountOrganizationHook,
  ],
})
export class TenancyModule {}
