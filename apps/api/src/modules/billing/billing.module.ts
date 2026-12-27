import { Module } from '@nestjs/common';
import { type Clock, encodeTypeId, ID_PREFIXES, type IdGenerator } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import type { ErrorReporter } from '@sb/telemetry';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';

import type { CacheInvalidationBus } from '../../runtime/cache/cache-invalidation.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import {
  API_ENV,
  CACHE_INVALIDATION,
  CLOCK,
  DATABASE,
  ERROR_REPORTER,
  ID_GENERATOR,
  LOGGER,
} from '../../runtime/tokens.ts';
import { BillingProviderSlot, type BillingSettings } from './application/billing-ports.ts';
import { BillingRounds } from './application/billing-rounds.ts';
import { SubscriptionBilling } from './application/subscription-billing.ts';
import { EntitlementsService } from './application/entitlements-service.ts';
import { PlanCatalog } from './application/plan-catalog.ts';
import { StaffBilling } from './application/staff-billing.ts';
import { BillingSubscriptions } from './application/subscriptions.ts';
import { UsageMeters } from './application/usage.ts';
import { PostgresBillingRepository } from './infrastructure/postgres-billing-repository.ts';
import { PostgresBillingLedger } from './infrastructure/postgres-billing-ledger.ts';
import { staffBillingRecords } from './infrastructure/postgres-staff-billing.ts';
import { PostgresPlanCatalog } from './infrastructure/postgres-plan-catalog.ts';
import { BillingController } from './interface/billing.controller.ts';
import {
  BillingCycleProcessor,
  BillingPaymentsProcessor,
} from './interface/billing-jobs.processors.ts';
import { PublicPlansController } from './interface/public-plans.controller.ts';
import { UsageController } from './interface/usage.controller.ts';

function settingsOf(env: ApiEnv): BillingSettings {
  const admin = env.ADMIN_URL.replace(/\/+$/, '');
  return {
    seller: {
      name: env.BILLING_SELLER_NAME,
      email: env.BILLING_SELLER_EMAIL ?? '',
      taxId: env.BILLING_SELLER_TAX_ID,
      address: env.BILLING_SELLER_ADDRESS.replaceAll('|', '\n'),
      countryCode: env.BILLING_SELLER_COUNTRY,
    },
    taxPercent: env.BILLING_TAX_PERCENT ?? null,
    returnUrl: (storeId, invoiceId) =>
      `${admin}/stores/${encodeTypeId(ID_PREFIXES.store, storeId)}/settings/plan` +
      `?invoice=${encodeTypeId(ID_PREFIXES.billingInvoice, invoiceId)}`,
  };
}

/** What the billing module offers other modules, in either process; its responsibility is its row in system architecture §6.1. */
@Module({
  providers: [
    {
      provide: PostgresBillingRepository,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new PostgresBillingRepository(db),
    },
    {
      provide: EntitlementsService,
      inject: [PostgresBillingRepository, CLOCK, CACHE_INVALIDATION],
      useFactory: (
        repository: PostgresBillingRepository,
        clock: Clock,
        invalidation: CacheInvalidationBus,
      ) => new EntitlementsService(repository, clock, invalidation),
    },
    {
      provide: BillingSubscriptions,
      inject: [PostgresBillingRepository],
      useFactory: (repository: PostgresBillingRepository) => new BillingSubscriptions(repository),
    },
    {
      provide: PlanCatalog,
      inject: [DATABASE, CLOCK, EntitlementsService],
      useFactory: (db: RuntimeDatabase, clock: Clock, entitlements: EntitlementsService) =>
        new PlanCatalog(new PostgresPlanCatalog(db), clock, entitlements),
    },
    {
      // Each module that has what a plan limits registers its counter (`UsageMeters.register`).
      provide: UsageMeters,
      inject: [EntitlementsService],
      useFactory: (entitlements: EntitlementsService) => new UsageMeters(entitlements),
    },
    // The payments module, above this one, hands its adapter over (`BillingProviderSlot.set`).
    { provide: BillingProviderSlot, useFactory: () => new BillingProviderSlot() },
    {
      provide: PostgresBillingLedger,
      inject: [DATABASE, UnitOfWork],
      useFactory: (db: RuntimeDatabase, units: UnitOfWork) => new PostgresBillingLedger(db, units),
    },
    {
      provide: StaffBilling,
      inject: [PostgresBillingLedger, CLOCK],
      useFactory: (ledger: PostgresBillingLedger, clock: Clock) =>
        new StaffBilling(ledger, staffBillingRecords, clock),
    },
    {
      provide: SubscriptionBilling,
      inject: [
        API_ENV,
        CLOCK,
        ID_GENERATOR,
        PostgresBillingLedger,
        BillingProviderSlot,
        UsageMeters,
        EntitlementsService,
        UnitOfWork,
      ],
      useFactory: (
        env: ApiEnv,
        clock: Clock,
        ids: IdGenerator,
        ledger: PostgresBillingLedger,
        provider: BillingProviderSlot,
        meters: UsageMeters,
        entitlements: EntitlementsService,
        units: UnitOfWork,
      ) =>
        new SubscriptionBilling({
          clock,
          ids,
          ledger,
          provider,
          settings: settingsOf(env),
          exceeded: (storeId, plan) => meters.over(storeId, plan.entitlements),
          changed: (storeId) => units.afterCommit(() => entitlements.invalidate(storeId)),
        }),
    },
  ],
  exports: [
    BillingProviderSlot,
    BillingSubscriptions,
    EntitlementsService,
    PlanCatalog,
    PostgresBillingLedger,
    StaffBilling,
    SubscriptionBilling,
    UsageMeters,
  ],
})
export class BillingModule {}

/** The billing module's routes, in the HTTP process alone. */
@Module({
  imports: [BillingModule],
  controllers: [BillingController, PublicPlansController, UsageController],
})
export class BillingApiModule {}

/** Billing in the worker (P7.2.5): renewals, and payments whose browser never came back. */
@Module({
  imports: [BillingModule],
  providers: [
    {
      provide: BillingRounds,
      inject: [CLOCK, PostgresBillingLedger, SubscriptionBilling, LOGGER, ERROR_REPORTER],
      useFactory: (
        clock: Clock,
        due: PostgresBillingLedger,
        billing: SubscriptionBilling,
        logger: Logger,
        errors: ErrorReporter,
      ) =>
        new BillingRounds({
          clock,
          due,
          billing,
          onFailure: (error, storeId) => {
            logger.error(
              { event: 'billing.round_failed', storeId, err: error },
              'The subscription of a store could not be looked at',
            );
            errors.report(error);
          },
        }),
    },
    {
      provide: BillingCycleProcessor,
      inject: [BillingRounds],
      useFactory: (rounds: BillingRounds) => new BillingCycleProcessor(rounds),
    },
    {
      provide: BillingPaymentsProcessor,
      inject: [BillingRounds],
      useFactory: (rounds: BillingRounds) => new BillingPaymentsProcessor(rounds),
    },
  ],
  exports: [BillingCycleProcessor, BillingPaymentsProcessor],
})
export class BillingWorkerModule {}
