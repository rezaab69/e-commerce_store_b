import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import type { SecretBox } from '../../runtime/security/key-management.ts';
import {
  API_ENV,
  CLOCK,
  ERROR_REPORTER,
  ID_GENERATOR,
  LOGGER,
  SECRET_BOX,
} from '../../runtime/tokens.ts';
import { BillingModule, BillingProviderSlot } from '../billing/index.ts';
import { LaunchChecks, TenancyModule, TenancyWorkerModule } from '../tenancy/index.ts';
import { ProviderHealth } from './application/health.ts';
import { PaymentMethods } from './application/methods.ts';
import { PaymentNotifications } from './application/notifications.ts';
import type { NotificationDependencies, SessionDependencies } from './application/ports.ts';
import { OrderPayments } from './application/order-payments.ts';
import { PaymentReconciliation } from './application/reconciling.ts';
import type { PaymentProviders } from './application/provider.ts';
import { PaymentSessions } from './application/sessions.ts';
import {
  billingProvider,
  OutboxPaymentEvents,
  paymentProviders,
  paymentUnits,
  SecretBoxVault,
} from './infrastructure/payment-adapters.ts';
import { QueuedPaymentWork } from './infrastructure/payment-jobs.ts';
import { PaymentMetrics } from './infrastructure/payment-measures.ts';
import { paymentRepositories } from './infrastructure/postgres-payment-repositories.ts';
import { PaymentNotificationsController } from './interface/payment-notifications.controller.ts';
import { PaymentProvidersController } from './interface/payment-providers.controller.ts';
import {
  PaymentCheckProcessor,
  PaymentNightlyProcessor,
  PaymentNightlyScheduleProcessor,
  PaymentNotificationProcessor,
} from './interface/payment.processors.ts';
import {
  PAYMENT_PROVIDER_ADAPTERS,
  PAYMENTS_QUEUE,
  PAYMENTS_SCHEDULED_QUEUE,
} from './payments.tokens.ts';

/** What sessions and notifications both need. */
const PAYMENT_DEPENDENCIES = Symbol('PAYMENT_DEPENDENCIES');

const providers = [
  {
    provide: PAYMENT_PROVIDER_ADAPTERS,
    inject: [API_ENV],
    useFactory: (env: ApiEnv): PaymentProviders => paymentProviders(env),
  },
  {
    provide: PAYMENTS_QUEUE,
    inject: [API_ENV],
    useFactory: (env: ApiEnv): Queue =>
      new Queue('payments', producerQueueOptions(env, 'sb-payments')),
  },
  {
    provide: PAYMENT_DEPENDENCIES,
    inject: [
      CLOCK,
      ID_GENERATOR,
      UnitOfWork,
      SECRET_BOX,
      PAYMENT_PROVIDER_ADAPTERS,
      PAYMENTS_QUEUE,
      LOGGER,
      ERROR_REPORTER,
    ],
    useFactory: (
      clock: Clock,
      ids: IdGenerator,
      units: UnitOfWork,
      box: SecretBox,
      adapters: PaymentProviders,
      queue: Queue,
      logger: Logger,
      errors: ErrorReporter,
    ): SessionDependencies & NotificationDependencies => ({
      clock,
      health: new ProviderHealth(clock),
      ids,
      providers: adapters,
      vault: new SecretBoxVault(box),
      units: paymentUnits(units),
      ...paymentRepositories(units),
      events: new OutboxPaymentEvents(units),
      measures: new PaymentMetrics(units),
      work: new QueuedPaymentWork(queue, units, (error) => {
        logger.error(
          { event: 'payments.check_not_queued', err: error },
          'The check of a payment could not be queued',
        );
        errors.report(error);
      }),
    }),
  },
  {
    provide: PaymentSessions,
    inject: [PAYMENT_DEPENDENCIES],
    useFactory: (deps: SessionDependencies) => new PaymentSessions(deps),
  },
  {
    provide: OrderPayments,
    inject: [PAYMENT_DEPENDENCIES],
    useFactory: (deps: SessionDependencies) => new OrderPayments(deps),
  },
  {
    provide: PaymentNotifications,
    inject: [PAYMENT_DEPENDENCIES, PaymentSessions],
    useFactory: (deps: NotificationDependencies, sessions: PaymentSessions) =>
      new PaymentNotifications(deps, sessions),
  },
];

/** Gives the billing module the platform's own account at the gateway (P7-WP2). */
@Injectable()
class PlatformPayments {
  constructor(
    @Inject(BillingProviderSlot) slot: BillingProviderSlot,
    @Inject(PAYMENT_PROVIDER_ADAPTERS) adapters: PaymentProviders,
    @Inject(API_ENV) env: ApiEnv,
  ) {
    const provider = billingProvider(adapters, env);
    if (provider !== null) slot.set(provider);
  }
}

@Injectable()
class PaymentsQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(PAYMENTS_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The payments module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [BillingModule, TenancyModule],
  controllers: [PaymentProvidersController, PaymentNotificationsController],
  providers: [
    ...providers,
    PlatformPayments,
    PaymentsQueueCloser,
    {
      provide: PaymentMethods,
      inject: [PAYMENT_DEPENDENCIES],
      useFactory: (deps: SessionDependencies) => new PaymentMethods(deps),
    },
  ],
  exports: [OrderPayments, PaymentMethods, PaymentSessions],
})
export class PaymentsModule {
  constructor(
    @Inject(LaunchChecks) checks: LaunchChecks,
    @Inject(PaymentMethods) methods: PaymentMethods,
  ) {
    checks.register('payments', ({ currencyCode }) => methods.hasEnabled(currencyCode));
  }
}

@Injectable()
class ScheduledQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(PAYMENTS_SCHEDULED_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The payments module of the worker: checks, notifications and the nightly round (P4.6.6). */
@Module({
  imports: [BillingModule, TenancyWorkerModule],
  providers: [
    ...providers,
    PlatformPayments,
    PaymentsQueueCloser,
    {
      provide: PAYMENTS_SCHEDULED_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('scheduled', producerQueueOptions(env, 'sb-worker-payments')),
    },
    ScheduledQueueCloser,
    {
      provide: PaymentReconciliation,
      inject: [PAYMENT_DEPENDENCIES, PaymentSessions, LOGGER, ERROR_REPORTER],
      useFactory: (
        deps: SessionDependencies,
        sessions: PaymentSessions,
        logger: Logger,
        errors: ErrorReporter,
      ) =>
        new PaymentReconciliation(deps, sessions, (message, about) => {
          logger.error({ event: 'payments.late_payment', ...about }, message);
          errors.report(new Error(message));
        }),
    },
    PaymentCheckProcessor,
    PaymentNotificationProcessor,
    PaymentNightlyProcessor,
    PaymentNightlyScheduleProcessor,
  ],
  exports: [
    OrderPayments,
    PaymentReconciliation,
    PaymentSessions,
    PaymentCheckProcessor,
    PaymentNotificationProcessor,
    PaymentNightlyProcessor,
    PaymentNightlyScheduleProcessor,
  ],
})
export class PaymentsWorkerModule {}
