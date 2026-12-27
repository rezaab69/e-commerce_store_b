import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Clock, type IdGenerator, InvariantError } from '@sb/core';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { PostgresIdempotencyStore } from '../../runtime/database/idempotency-store.ts';
import { erasingPersonalData } from '../../runtime/database/personal-data-lock.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { InProcessRateLimiter, ValkeyRateLimiter } from '../../runtime/http/rate-limit.ts';
import { oncePerMinute } from '../../runtime/logging/throttled-report.ts';
import { EveryStoreProcessor } from '../../runtime/queue/every-store.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import {
  API_ENV,
  CLOCK,
  ERROR_REPORTER,
  ID_GENERATOR,
  LOGGER,
  VALKEY,
} from '../../runtime/tokens.ts';
import { IdentityModule } from '../identity/index.ts';
import {
  GetCustomerAccounts,
  StoreDirectory,
  TenancyModule,
  TenancyWorkerModule,
} from '../tenancy/index.ts';
import { CustomerTransfer } from './application/customer-transfer.ts';
import { CustomerUseCases } from './application/customers.ts';
import { EmailPreferences, MarketingAudience } from './application/email-preferences.ts';
import { NewsletterSignUp } from './application/newsletter.ts';
import { CustomerNames } from './application/names.ts';
import { OrderCustomers } from './application/order-customers.ts';
import { PersonalData, PersonalDataUseCases } from './application/personal-data.ts';
import type { CustomerDependencies, SignInCodeRequests } from './application/ports.ts';
import { CustomerSegments, SegmentUseCases } from './application/segments.ts';
import { SignInCodes } from './application/sign-in-codes.ts';
import { SignInUseCases } from './application/sign-in.ts';
import {
  CUSTOMERS_EMAIL_QUEUE,
  CUSTOMERS_SCHEDULED_QUEUE,
  SEGMENT_COUNTS_SCHEDULE,
  SIGN_IN_LIMITER,
} from './customers.tokens.ts';
import { BucketSignInLimiter } from './infrastructure/bucket-sign-in-limiter.ts';
import { customerPersonalData } from './infrastructure/customer-personal-data.ts';
import {
  QueuedSignInCodes,
  segmentCountsJob,
  segmentCountsScheduleJob,
} from './infrastructure/customer-jobs.ts';
import { KeyedMarketingTokens } from './infrastructure/marketing-tokens.ts';
import { OutboxCustomerEvents } from './infrastructure/outbox-customer-events.ts';
import { customerRepositoryOf } from './infrastructure/postgres-customer-repository.ts';
import { segmentRepositoryOf } from './infrastructure/postgres-segment-repository.ts';
import { signInRepositoryOf } from './infrastructure/postgres-sign-in-repository.ts';
import { KeyedSignInSecrets } from './infrastructure/sign-in-secrets.ts';
import {
  SegmentCountsProcessor,
  SignInCleanupProcessor,
  SignInCleanupScheduleProcessor,
} from './interface/customer-jobs.processor.ts';
import { CustomersController } from './interface/customers.controller.ts';
import { EmailPreferencesController } from './interface/email-preferences.controller.ts';
import { NewsletterController } from './interface/newsletter.controller.ts';
import { SegmentsController } from './interface/segments.controller.ts';
import { ShopperAccountController } from './interface/shopper-account.controller.ts';
import { ShopperSessions } from './interface/shopper-sessions.ts';

function dependencies(clock: Clock, ids: IdGenerator, units: UnitOfWork): CustomerDependencies {
  return {
    clock,
    ids,
    customers: customerRepositoryOf(units),
    signIns: signInRepositoryOf(units),
    segments: segmentRepositoryOf(units),
    events: new OutboxCustomerEvents(units, ids, customerRepositoryOf(units)),
  };
}

/** What both processes build of the shared dependencies alone. */
const sharedProviders = [CustomerNames, CustomerSegments, SegmentUseCases, CustomerTransfer].map(
  (UseCases) => ({
    provide: UseCases,
    inject: [CLOCK, ID_GENERATOR, UnitOfWork],
    useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
      new UseCases(dependencies(clock, ids, units)),
  }),
);

const preferenceProviders = [EmailPreferences, MarketingAudience].map((UseCases) => ({
  provide: UseCases,
  inject: [API_ENV, CLOCK, ID_GENERATOR, UnitOfWork],
  useFactory: (env: ApiEnv, clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
    new UseCases({
      ...dependencies(clock, ids, units),
      tokens: new KeyedMarketingTokens(env.PREVIEW_TOKEN_KEYS),
    }),
}));

/** The customers of orders, for the checkout (P4-WP7). */
const orderCustomersProvider = {
  provide: OrderCustomers,
  inject: [CLOCK, ID_GENERATOR, UnitOfWork],
  useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
    new OrderCustomers(dependencies(clock, ids, units)),
};

function signInUseCases(
  env: ApiEnv,
  shared: CustomerDependencies,
  codeRequests: SignInCodeRequests,
): SignInUseCases {
  const secrets = new KeyedSignInSecrets(env.PREVIEW_TOKEN_KEYS);
  return new SignInUseCases({ ...shared, secrets, codeRequests });
}

@Injectable()
class EmailQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(CUSTOMERS_EMAIL_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The customers module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [IdentityModule, TenancyModule],
  controllers: [
    CustomersController,
    SegmentsController,
    ShopperAccountController,
    NewsletterController,
    EmailPreferencesController,
  ],
  providers: [
    ...sharedProviders,
    ...preferenceProviders,
    {
      provide: NewsletterSignUp,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        new NewsletterSignUp(dependencies(clock, ids, units)),
    },
    {
      provide: CUSTOMERS_EMAIL_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('email', producerQueueOptions(env, 'sb-api-customer-email')),
    },
    EmailQueueCloser,
    {
      provide: CustomerUseCases,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        new CustomerUseCases(dependencies(clock, ids, units)),
    },
    {
      provide: SignInUseCases,
      inject: [
        API_ENV,
        CLOCK,
        ID_GENERATOR,
        UnitOfWork,
        CUSTOMERS_EMAIL_QUEUE,
        LOGGER,
        ERROR_REPORTER,
      ],
      useFactory: (
        env: ApiEnv,
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        queue: Queue,
        logger: Logger,
        errors: ErrorReporter,
      ) =>
        signInUseCases(
          env,
          dependencies(clock, ids, units),
          new QueuedSignInCodes(queue, units, (error) => {
            logger.error(
              { event: 'customers.sign_in_code_not_queued', err: error },
              'A sign-in code could not be queued',
            );
            errors.report(error);
          }),
        ),
    },
    {
      provide: SIGN_IN_LIMITER,
      inject: [VALKEY, CLOCK, LOGGER],
      useFactory: (valkey: Redis, clock: Clock, logger: Logger) =>
        new BucketSignInLimiter(
          new ValkeyRateLimiter(
            valkey,
            clock,
            new InProcessRateLimiter(clock),
            oncePerMinute(clock, (error) => {
              logger.warn(
                { event: 'customers.sign_ins_limited_in_process', err: error },
                'Valkey is unreachable: sign-ins of shoppers are limited in this process',
              );
            }),
          ),
        ),
    },
    {
      provide: ShopperSessions,
      inject: [SignInUseCases, GetCustomerAccounts],
      useFactory: (signIn: SignInUseCases, accounts: GetCustomerAccounts) =>
        new ShopperSessions(signIn, accounts),
    },
    orderCustomersProvider,
    {
      provide: PersonalData,
      inject: [UnitOfWork, CLOCK],
      useFactory: (units: UnitOfWork, clock: Clock): PersonalData => {
        const data = new PersonalData();
        data.register('customer', customerPersonalData(units, clock));
        return data;
      },
    },
    {
      provide: PersonalDataUseCases,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, PersonalData, PostgresIdempotencyStore],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        data: PersonalData,
        responses: PostgresIdempotencyStore,
      ) =>
        new PersonalDataUseCases(
          {
            ...dependencies(clock, ids, units),
            holdCopies: erasingPersonalData(units),
            forgetResponses: (email) => responses.emptyResponsesAbout(units.context.storeId, email),
          },
          data,
        ),
    },
  ],
  exports: [CustomerNames, CustomerSegments, OrderCustomers, PersonalData, ShopperSessions],
})
export class CustomersModule {}

@Injectable()
class ScheduledQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(CUSTOMERS_SCHEDULED_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The customers module of the worker: sign-in codes to send, and the nightly deletion. */
@Module({
  imports: [TenancyWorkerModule],
  providers: [
    {
      provide: CUSTOMERS_SCHEDULED_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('scheduled', producerQueueOptions(env, 'sb-worker-customers')),
    },
    ScheduledQueueCloser,
    {
      provide: SignInUseCases,
      inject: [API_ENV, CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (env: ApiEnv, clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        signInUseCases(env, dependencies(clock, ids, units), {
          request: () =>
            Promise.reject(new InvariantError('Codes are asked for in the API, not the worker')),
        }),
    },
    {
      provide: SignInCodes,
      inject: [SignInUseCases],
      useFactory: (signIn: SignInUseCases) => new SignInCodes(signIn),
    },
    ...sharedProviders,
    ...preferenceProviders,
    SegmentCountsProcessor,
    {
      provide: SEGMENT_COUNTS_SCHEDULE,
      inject: [StoreDirectory, CUSTOMERS_SCHEDULED_QUEUE, CLOCK],
      useFactory: (stores: StoreDirectory, queue: Queue, clock: Clock) =>
        new EveryStoreProcessor(segmentCountsScheduleJob, segmentCountsJob, 'hour', {
          stores,
          queue,
          clock,
        }),
    },
    SignInCleanupProcessor,
    SignInCleanupScheduleProcessor,
    orderCustomersProvider,
  ],
  exports: [
    CustomerNames,
    CustomerSegments,
    CustomerTransfer,
    MarketingAudience,
    OrderCustomers,
    SEGMENT_COUNTS_SCHEDULE,
    SegmentCountsProcessor,
    SignInCodes,
    SignInCleanupProcessor,
    SignInCleanupScheduleProcessor,
  ],
})
export class CustomersWorkerModule {}
