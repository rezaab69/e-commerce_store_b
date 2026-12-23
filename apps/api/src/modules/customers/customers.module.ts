import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Clock, type IdGenerator, InvariantError } from '@sb/core';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import type { EmailProvider } from '../../runtime/email/email.ts';
import { InProcessRateLimiter, ValkeyRateLimiter } from '../../runtime/http/rate-limit.ts';
import { oncePerMinute } from '../../runtime/logging/throttled-report.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import {
  API_ENV,
  CLOCK,
  EMAIL_PROVIDER,
  ERROR_REPORTER,
  ID_GENERATOR,
  LOGGER,
  VALKEY,
} from '../../runtime/tokens.ts';
import { GetCustomerAccounts, TenancyModule, TenancyWorkerModule } from '../tenancy/index.ts';
import { CustomerUseCases } from './application/customers.ts';
import { OrderCustomers } from './application/order-customers.ts';
import type { CustomerDependencies, SignInCodeRequests } from './application/ports.ts';
import { SignInUseCases } from './application/sign-in.ts';
import {
  CUSTOMERS_EMAIL_QUEUE,
  CUSTOMERS_SCHEDULED_QUEUE,
  SIGN_IN_CODE_SENDER,
  SIGN_IN_LIMITER,
} from './customers.tokens.ts';
import { BucketSignInLimiter } from './infrastructure/bucket-sign-in-limiter.ts';
import { QueuedSignInCodes } from './infrastructure/customer-jobs.ts';
import { OutboxCustomerEvents } from './infrastructure/outbox-customer-events.ts';
import { customerRepositoryOf } from './infrastructure/postgres-customer-repository.ts';
import { signInRepositoryOf } from './infrastructure/postgres-sign-in-repository.ts';
import { LocalizedSignInCodeSender } from './infrastructure/sign-in-code-sender.ts';
import { KeyedSignInSecrets } from './infrastructure/sign-in-secrets.ts';
import {
  SignInCleanupProcessor,
  SignInCleanupScheduleProcessor,
  SignInCodeEmailProcessor,
} from './interface/customer-jobs.processor.ts';
import { CustomersController } from './interface/customers.controller.ts';
import { ShopperAccountController } from './interface/shopper-account.controller.ts';
import { ShopperSessions } from './interface/shopper-sessions.ts';

function dependencies(clock: Clock, ids: IdGenerator, units: UnitOfWork): CustomerDependencies {
  return {
    clock,
    ids,
    customers: customerRepositoryOf(units),
    signIns: signInRepositoryOf(units),
    events: new OutboxCustomerEvents(units),
  };
}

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
  imports: [TenancyModule],
  controllers: [CustomersController, ShopperAccountController],
  providers: [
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
  ],
  exports: [OrderCustomers, ShopperSessions],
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

/** The customers module of the worker: sign-in codes by email, and the nightly deletion. */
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
      provide: SIGN_IN_CODE_SENDER,
      inject: [EMAIL_PROVIDER],
      useFactory: (email: EmailProvider) => new LocalizedSignInCodeSender(email),
    },
    {
      provide: SignInUseCases,
      inject: [API_ENV, CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (env: ApiEnv, clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        signInUseCases(env, dependencies(clock, ids, units), {
          request: () =>
            Promise.reject(new InvariantError('Codes are asked for in the API, not the worker')),
        }),
    },
    SignInCodeEmailProcessor,
    SignInCleanupProcessor,
    SignInCleanupScheduleProcessor,
    orderCustomersProvider,
  ],
  exports: [
    OrderCustomers,
    SignInCodeEmailProcessor,
    SignInCleanupProcessor,
    SignInCleanupScheduleProcessor,
  ],
})
export class CustomersWorkerModule {}
