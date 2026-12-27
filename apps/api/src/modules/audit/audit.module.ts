import { type FactoryProvider, Module } from '@nestjs/common';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { IdentityAccounts, IdentityModule, IdentityWorkerModule } from '../identity/index.ts';
import { AuditTrail } from './application/audit-trail.ts';
import { PostgresAuditTrail } from './infrastructure/postgres-audit-trail.ts';
import { AuditController } from './interface/audit.controller.ts';

const trailProvider: FactoryProvider<AuditTrail> = {
  provide: AuditTrail,
  inject: [UnitOfWork, IdentityAccounts],
  useFactory: (units: UnitOfWork, accounts: IdentityAccounts) =>
    new AuditTrail(
      () => new PostgresAuditTrail(units.scope),
      (ids) => accounts.byIds(ids),
    ),
};

/** The audit module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [IdentityModule],
  controllers: [AuditController],
  providers: [trailProvider],
})
export class AuditModule {}

/** The audit module of the worker: the bulk module's export reads it. */
@Module({
  imports: [IdentityWorkerModule],
  providers: [trailProvider],
  exports: [AuditTrail],
})
export class AuditWorkerModule {}
