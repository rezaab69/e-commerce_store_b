import { setTimeout as sleep } from 'node:timers/promises';

import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Clock, type IdGenerator, InvariantError } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import { MESSAGES, SOURCE_LOCALE, SUPPORTED_LOCALES } from '@sb/i18n';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { SecretBox } from '../../runtime/security/key-management.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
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
  SECRET_BOX,
  VALKEY,
} from '../../runtime/tokens.ts';
import type { ExternalIdentityProvider, IdentityDependencies } from './application/ports.ts';
import { createIdentityUseCases, type IdentityUseCases } from './application/use-cases.ts';
import { IDENTITY_USE_CASES } from './identity.tokens.ts';
import { AccountCreationHooks } from './infrastructure/account-creation-hooks.ts';
import { SignUpAdmission } from './infrastructure/sign-up-admission.ts';
import { QueuedAccountEmailRequests } from './infrastructure/account-email-queue.ts';
import {
  adminAccountLinks,
  LocalizedAccountEmailSender,
} from './infrastructure/account-email-sender.ts';
import { Argon2PasswordHasher } from './infrastructure/argon2-password-hasher.ts';
import { InProcessAttemptLimiter } from './infrastructure/in-process-attempt-limiter.ts';
import { NoopBotChallenge, OfflineBreachedPasswordChecker } from './infrastructure/local-guards.ts';
import { OidcProvider } from './infrastructure/oidc-provider.ts';
import { UnitOfWorkMerchantLog } from './infrastructure/merchant-log.ts';
import { PostgresIdentityStore } from './infrastructure/postgres-identity-store.ts';
import { RandomSecretTokens } from '../../runtime/security/secret-tokens.ts';
import { oncePerMinute } from '../../runtime/logging/throttled-report.ts';
import { ValkeyAttemptLimiter } from './infrastructure/valkey-attempt-limiter.ts';
import { WebAuthnCeremonies } from './infrastructure/webauthn-ceremonies.ts';
import { AccountEmailProcessor } from './interface/account-email.processor.ts';
import { CredentialCleanupProcessor } from './interface/credential-cleanup.processor.ts';
import { IdentityAccounts } from './interface/accounts.ts';
import { AuthController } from './interface/auth.controller.ts';
import { PreferencesController } from './interface/preferences.controller.ts';
import { ConsoleIdentity } from './interface/console-identity.ts';
import { SessionAuthenticator } from './interface/session-authenticator.ts';

const EMAIL_QUEUE = Symbol('EMAIL_QUEUE');

type SharedDependencies = Omit<
  IdentityDependencies,
  'admits' | 'limiter' | 'emailRequests' | 'emailSender' | 'external' | 'staffExternal'
>;

function sharedDependencies(
  env: ApiEnv,
  db: RuntimeDatabase,
  clock: Clock,
  ids: IdGenerator,
  hooks: AccountCreationHooks,
  units: UnitOfWork,
  vault: SecretBox,
): SharedDependencies {
  return {
    store: new PostgresIdentityStore(db, hooks, () => units.controlTransaction()),
    clock,
    ids,
    hasher: new Argon2PasswordHasher(),
    breached: new OfflineBreachedPasswordChecker(),
    bot: new NoopBotChallenge(),
    tokens: new RandomSecretTokens(),
    vault,
    ceremonies: new WebAuthnCeremonies(
      env.ADMIN_URL,
      MESSAGES[SOURCE_LOCALE].admin.shell.productName,
    ),
    merchantLog: new UnitOfWorkMerchantLog(units),
    productName: MESSAGES[SOURCE_LOCALE].admin.shell.productName,
    links: adminAccountLinks(env.ADMIN_URL),
    sleep: async (milliseconds) => {
      if (milliseconds > 0) await sleep(milliseconds);
    },
    locales: SUPPORTED_LOCALES,
  };
}

/** The provider of the configuration; it is off unless all of it is there. */
function externalProvider(
  env: ApiEnv,
  redirectUri: string,
  clock: Clock,
  report: (error: unknown) => void,
): ExternalIdentityProvider | null {
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: secret } = env;
  if (issuer === undefined || clientId === undefined || secret === undefined) return null;
  return new OidcProvider(
    {
      name: env.OIDC_NAME,
      issuer,
      clientId,
      clientSecret: secret,
      redirectUri,
    },
    { now: () => clock.now(), report },
  );
}

/** A port this process never uses: the API does not send email, the worker does not enqueue it. */
function notInThisProcess(what: string): () => Promise<never> {
  return () => Promise.reject(new InvariantError(`${what} does not happen in this process`));
}

/** Calls `report` at most once a minute, so that an outage is reported, not every request. */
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
  controllers: [AuthController, PreferencesController],
  providers: [
    {
      provide: EMAIL_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('email', producerQueueOptions(env, 'sb-api-email')),
    },
    EmailQueueCloser,
    AccountCreationHooks,
    SignUpAdmission,
    SessionAuthenticator,
    IdentityAccounts,
    ConsoleIdentity,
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
        UnitOfWork,
        SECRET_BOX,
        SignUpAdmission,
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
        units: UnitOfWork,
        vault: SecretBox,
        admission: SignUpAdmission,
      ): IdentityUseCases => {
        const providerFor = (app: string): ExternalIdentityProvider | null =>
          externalProvider(env, `${app.replace(/\/+$/, '')}/sign-in/external`, clock, (error) => {
            logger.warn(
              { event: 'identity.external_sign_in_failed', err: error },
              'A sign-in at the external identity provider failed',
            );
          });
        return createIdentityUseCases({
          ...sharedDependencies(env, db, clock, ids, hooks, units, vault),
          admits: (email) => admission.admits(email),
          external: providerFor(env.ADMIN_URL),
          staffExternal: env.CONSOLE_URL === undefined ? null : providerFor(env.CONSOLE_URL),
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
        });
      },
    },
  ],
  exports: [
    AccountCreationHooks,
    ConsoleIdentity,
    IdentityAccounts,
    SessionAuthenticator,
    SignUpAdmission,
  ],
})
export class IdentityModule {}

/**
 * The identity module of the worker process: it sends the account emails and deletes spent
 * credentials.
 */
@Module({
  providers: [
    {
      provide: IDENTITY_USE_CASES,
      inject: [API_ENV, DATABASE, CLOCK, ID_GENERATOR, EMAIL_PROVIDER, UnitOfWork, SECRET_BOX],
      useFactory: (
        env: ApiEnv,
        db: RuntimeDatabase,
        clock: Clock,
        ids: IdGenerator,
        email: EmailProvider,
        units: UnitOfWork,
        vault: SecretBox,
      ): IdentityUseCases =>
        createIdentityUseCases({
          // Nobody signs up in the worker, so no hook is registered.
          ...sharedDependencies(env, db, clock, ids, new AccountCreationHooks(), units, vault),
          admits: () => Promise.resolve(false),
          external: null,
          staffExternal: null,
          limiter: new InProcessAttemptLimiter(clock),
          emailRequests: { request: notInThisProcess('Queueing email') },
          emailSender: new LocalizedAccountEmailSender(email),
        }),
    },
    AccountEmailProcessor,
    CredentialCleanupProcessor,
    IdentityAccounts,
  ],
  exports: [AccountEmailProcessor, CredentialCleanupProcessor, IdentityAccounts],
})
export class IdentityWorkerModule {}
