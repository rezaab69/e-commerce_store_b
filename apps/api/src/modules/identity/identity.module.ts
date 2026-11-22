import { setTimeout as sleep } from 'node:timers/promises';

import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Clock, type IdGenerator, InvariantError } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import { SUPPORTED_LOCALES } from '@sb/i18n';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import type { EmailProvider } from '../../runtime/email/email.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import {
  API_ENV,
  CLOCK,
  DATABASE,
  EMAIL_PROVIDER,
  ERROR_REPORTER,
  ID_GENERATOR,
  LOGGER,
  VALKEY,
} from '../../runtime/tokens.ts';
import type { IdentityDependencies } from './application/ports.ts';
import { createIdentityUseCases, type IdentityUseCases } from './application/use-cases.ts';
import { IDENTITY_USE_CASES } from './identity.tokens.ts';
import { AccountCreationHooks } from './infrastructure/account-creation-hooks.ts';
import { QueuedAccountEmailRequests } from './infrastructure/account-email-queue.ts';
import {
  adminAccountLinks,
  LocalizedAccountEmailSender,
} from './infrastructure/account-email-sender.ts';
import { Argon2PasswordHasher } from './infrastructure/argon2-password-hasher.ts';
import { InProcessAttemptLimiter } from './infrastructure/in-process-attempt-limiter.ts';
import { NoopBotChallenge, OfflineBreachedPasswordChecker } from './infrastructure/local-guards.ts';
import { PostgresIdentityStore } from './infrastructure/postgres-identity-store.ts';
import { RandomSecretTokens } from './infrastructure/secret-tokens.ts';
import { ValkeyAttemptLimiter } from './infrastructure/valkey-attempt-limiter.ts';
import { AccountEmailProcessor } from './interface/account-email.processor.ts';
import { AuthController } from './interface/auth.controller.ts';
import { SessionAuthenticator } from './interface/session-authenticator.ts';

const EMAIL_QUEUE = Symbol('EMAIL_QUEUE');

type SharedDependencies = Omit<IdentityDependencies, 'limiter' | 'emailRequests' | 'emailSender'>;

function sharedDependencies(
  env: ApiEnv,
  db: RuntimeDatabase,
  clock: Clock,
  ids: IdGenerator,
  hooks: AccountCreationHooks,
): SharedDependencies {
  return {
    store: new PostgresIdentityStore(db, hooks),
    clock,
    ids,
    hasher: new Argon2PasswordHasher(),
    breached: new OfflineBreachedPasswordChecker(),
    bot: new NoopBotChallenge(),
    tokens: new RandomSecretTokens(),
    links: adminAccountLinks(env.ADMIN_URL),
    sleep: async (milliseconds) => {
      if (milliseconds > 0) await sleep(milliseconds);
    },
    locales: SUPPORTED_LOCALES,
  };
}

/** A port this process never uses: the API does not send email, the worker does not enqueue it. */
function notInThisProcess(what: string): () => Promise<never> {
  return () => Promise.reject(new InvariantError(`${what} does not happen in this process`));
}

/** Calls `report` at most once a minute, so that an outage is reported, not every request. */
function oncePerMinute(clock: Clock, report: (error: unknown) => void): (error: unknown) => void {
  let last = Number.NEGATIVE_INFINITY;
  return (error) => {
    const now = clock.now().getTime();
    if (now - last < 60_000) return;
    last = now;
    report(error);
  };
}

@Injectable()
class EmailQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(EMAIL_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The identity module of the HTTP process: the Auth API. */
@Module({
  controllers: [AuthController],
  providers: [
    {
      provide: EMAIL_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('email', producerQueueOptions(env, 'sb-api-email')),
    },
    EmailQueueCloser,
    AccountCreationHooks,
    SessionAuthenticator,
    {
      provide: IDENTITY_USE_CASES,
      inject: [
        API_ENV,
        DATABASE,
        VALKEY,
        CLOCK,
        ID_GENERATOR,
        LOGGER,
        ERROR_REPORTER,
        EMAIL_QUEUE,
        AccountCreationHooks,
      ],
      useFactory: (
        env: ApiEnv,
        db: RuntimeDatabase,
        valkey: Redis,
        clock: Clock,
        ids: IdGenerator,
        logger: Logger,
        errors: ErrorReporter,
        queue: Queue,
        hooks: AccountCreationHooks,
      ): IdentityUseCases =>
        createIdentityUseCases({
          ...sharedDependencies(env, db, clock, ids, hooks),
          limiter: new ValkeyAttemptLimiter(
            valkey,
            new InProcessAttemptLimiter(clock),
            oncePerMinute(clock, (error) => {
              logger.warn(
                { event: 'identity.attempts_counted_in_process', err: error },
                'Valkey is unreachable: attempts are counted in this process',
              );
            }),
          ),
          emailRequests: new QueuedAccountEmailRequests(queue, (error) => {
            logger.error(
              { event: 'identity.email_not_queued', err: error },
              'An account email could not be queued',
            );
            errors.report(error);
          }),
          emailSender: { send: notInThisProcess('Sending email') },
        }),
    },
  ],
  exports: [AccountCreationHooks, SessionAuthenticator],
})
export class IdentityModule {}

/** The identity module of the worker process: it sends the account emails. */
@Module({
  providers: [
    {
      provide: IDENTITY_USE_CASES,
      inject: [API_ENV, DATABASE, CLOCK, ID_GENERATOR, EMAIL_PROVIDER],
      useFactory: (
        env: ApiEnv,
        db: RuntimeDatabase,
        clock: Clock,
        ids: IdGenerator,
        email: EmailProvider,
      ): IdentityUseCases =>
        createIdentityUseCases({
          // Nobody signs up in the worker, so no hook is registered.
          ...sharedDependencies(env, db, clock, ids, new AccountCreationHooks()),
          limiter: new InProcessAttemptLimiter(clock),
          emailRequests: { request: notInThisProcess('Queueing email') },
          emailSender: new LocalizedAccountEmailSender(email),
        }),
    },
    AccountEmailProcessor,
  ],
  exports: [AccountEmailProcessor],
})
export class IdentityWorkerModule {}
