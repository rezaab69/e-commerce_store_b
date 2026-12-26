import { randomBytes } from 'node:crypto';

import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Clock, type IdGenerator, InvariantError } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import type { ErrorReporter } from '@sb/telemetry';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { oncePerMinute } from '../../runtime/logging/throttled-report.ts';
import { enqueueJob, producerQueueOptions } from '../../runtime/queue/job.ts';
import {
  API_ENV,
  CLOCK,
  DATABASE,
  ERROR_REPORTER,
  ID_GENERATOR,
  LOGGER,
} from '../../runtime/tokens.ts';
import { BillingModule, EntitlementsService } from '../billing/index.ts';
import { CustomDomains } from './application/custom-domains.ts';
import { DomainChecks } from './application/domain-checks.ts';
import type { DomainProvider } from './application/domain-provider.ts';
import { PlatformDomains } from './application/platform-domains.ts';
import type { HostnameRules } from './domain/hostname.ts';
import { DOMAIN_PROVIDER, DOMAINS_QUEUE } from './domains.tokens.ts';
import { DomainDirectory } from './infrastructure/domain-directory.ts';
import { domainChecksJob } from './infrastructure/domain-jobs.ts';
import { EdgeDomains } from './infrastructure/edge-domains.ts';
import { LocalDomains } from './infrastructure/local-domains.ts';
import { outboxDomainEvents } from './infrastructure/outbox-domain-events.ts';
import {
  PostgresCustomDomains,
  PostgresDueDomains,
} from './infrastructure/postgres-custom-domains.ts';
import { PostgresDomainRepository } from './infrastructure/postgres-domain-repository.ts';
import { ClosedStoreDomainsSubscriber } from './interface/closed-store.subscriber.ts';
import { DomainChecksProcessor } from './interface/domain-jobs.processor.ts';
import { DomainsController } from './interface/domains.controller.ts';
import { EdgeAddresses } from './interface/edge-addresses.ts';

/** Where merchants' records lead. */
const targetOf = (env: ApiEnv): string => env.DOMAINS_TARGET ?? env.STORES_DOMAIN;

function rulesOf(env: ApiEnv): HostnameRules {
  return {
    platformDomains: [env.PLATFORM_DOMAIN, env.STORES_DOMAIN, targetOf(env)],
    blocked: env.DOMAINS_BLOCKED ?? [],
    allowLocalhost: env.DOMAIN_PROVIDER === 'local',
  };
}

/** 192 random bits, readable in a DNS record. */
const createToken = (): string => randomBytes(24).toString('hex');

const provider = {
  provide: DOMAIN_PROVIDER,
  inject: [API_ENV],
  useFactory: (env: ApiEnv): DomainProvider =>
    env.DOMAIN_PROVIDER === 'local'
      ? new LocalDomains(targetOf(env))
      : new EdgeDomains(targetOf(env)),
};

@Injectable()
class DomainsQueueCloser implements OnApplicationShutdown {
  readonly #queue: Queue;

  constructor(@Inject(DOMAINS_QUEUE) queue: Queue) {
    this.#queue = queue;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#queue.close();
  }
}

/** The domains module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [BillingModule],
  controllers: [DomainsController],
  providers: [
    {
      provide: PlatformDomains,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): PlatformDomains =>
        new PlatformDomains(new PostgresDomainRepository(), env.STORES_DOMAIN),
    },
    {
      provide: DomainDirectory,
      inject: [DATABASE],
      useFactory: (db: RuntimeDatabase) => new DomainDirectory(db),
    },
    provider,
    {
      provide: DOMAINS_QUEUE,
      inject: [API_ENV],
      useFactory: (env: ApiEnv): Queue =>
        new Queue('scheduled', producerQueueOptions(env, 'sb-api-domains')),
    },
    DomainsQueueCloser,
    {
      provide: EdgeAddresses,
      inject: [DOMAIN_PROVIDER, API_ENV],
      useFactory: (edge: DomainProvider, env: ApiEnv) => new EdgeAddresses(edge, targetOf(env)),
    },
    {
      provide: CustomDomains,
      inject: [
        API_ENV,
        CLOCK,
        ID_GENERATOR,
        UnitOfWork,
        EntitlementsService,
        DOMAINS_QUEUE,
        LOGGER,
      ],
      useFactory: (
        env: ApiEnv,
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        entitlements: EntitlementsService,
        queue: Queue,
        logger: Logger,
      ): CustomDomains => {
        const notQueued = oncePerMinute(clock, (error) => {
          logger.warn(
            { event: 'domains.check_not_queued', err: error },
            'A look at a domain could not be queued: it waits for the next minute',
          );
        });
        return new CustomDomains({
          clock,
          ids,
          domains: new PostgresCustomDomains(units),
          events: outboxDomainEvents(units),
          rules: rulesOf(env),
          allowed: () => entitlements.has(units.context.storeId, 'domains.custom'),
          createToken,
          checkSoon: () =>
            units.afterCommit(() => {
              // Nobody waits for Valkey: what is due is looked at every minute anyway.
              enqueueJob(queue, domainChecksJob, {}).catch(notQueued);
              return Promise.resolve();
            }),
        });
      },
    },
  ],
  exports: [PlatformDomains, DomainDirectory],
})
export class DomainsModule {}

/** The domains module of the worker: it looks at DNS records and certificates (P5.7.2). */
@Module({
  providers: [
    provider,
    {
      provide: CustomDomains,
      inject: [API_ENV, CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (env: ApiEnv, clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        new CustomDomains({
          clock,
          ids,
          domains: new PostgresCustomDomains(units),
          events: outboxDomainEvents(units),
          rules: rulesOf(env),
          allowed: () => Promise.reject(new InvariantError('Domains are added in the API')),
          createToken,
          checkSoon: () => Promise.resolve(),
        }),
    },
    {
      provide: DomainChecksProcessor,
      inject: [DOMAIN_PROVIDER, CLOCK, DATABASE, UnitOfWork, CustomDomains, LOGGER, ERROR_REPORTER],
      useFactory: (
        domainProvider: DomainProvider,
        clock: Clock,
        db: RuntimeDatabase,
        units: UnitOfWork,
        custom: CustomDomains,
        logger: Logger,
        errors: ErrorReporter,
      ) =>
        new DomainChecksProcessor(
          new DomainChecks({
            clock,
            due: new PostgresDueDomains(db),
            provider: domainProvider,
            inStore: (storeId, fn) =>
              units.run({ storeId, actor: { kind: 'system', task: 'domain-check' } }, fn),
            domains: new PostgresCustomDomains(units),
            events: outboxDomainEvents(units),
            custom,
            onFailure: (error, { storeId, id }) => {
              logger.error(
                { event: 'domains.check_failed', storeId, domainId: id, err: error },
                'A domain could not be looked at',
              );
              errors.report(error);
            },
          }),
        ),
    },
    {
      provide: ClosedStoreDomainsSubscriber,
      inject: [CustomDomains],
      useFactory: (custom: CustomDomains) => new ClosedStoreDomainsSubscriber(custom),
    },
  ],
  exports: [DomainChecksProcessor, ClosedStoreDomainsSubscriber],
})
export class DomainsWorkerModule {}
