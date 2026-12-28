import { randomBytes } from 'node:crypto';

import {
  Injectable,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type Deprecation, ROUTE_CONTRACTS } from '@sb/contracts';
import type { Clock, IdGenerator } from '@sb/core';
import type { Logger } from 'pino';

import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { oncePerMinute } from '../../runtime/logging/throttled-report.ts';
import { RandomSecretTokens } from '../../runtime/security/secret-tokens.ts';
import { API_CLIENTS, CLOCK, ID_GENERATOR, LOGGER } from '../../runtime/tokens.ts';
import { BillingModule, EntitlementsService } from '../billing/index.ts';
import { IdentityModule } from '../identity/index.ts';
import { ApiTokenNames, ApiTokens } from './application/api-tokens.ts';
import { ApiTokenAccess } from './application/token-access.ts';
import { UsageRecorder } from './application/usage-recorder.ts';
import { PostgresApiTokens } from './infrastructure/postgres-api-tokens.ts';
import { ApiTokensController } from './interface/api-tokens.controller.ts';
import { TokenClients } from './interface/token-clients.ts';

const FLUSH_MS = 30_000;

const hashes = new RandomSecretTokens();

/** 256 random bits behind a prefix that scanners of repositories can look for. */
const secrets = {
  create(): { token: string; hash: string } {
    const token = `sbt_${randomBytes(32).toString('base64url')}`;
    return { token, hash: hashes.hash(token) };
  },
  hash: (token: string): string => hashes.hash(token),
};

/** The operations that will go, by `operationId`. */
const DEPRECATIONS: ReadonlyMap<string, Deprecation> = new Map(
  ROUTE_CONTRACTS.flatMap(({ deprecated, operationId }) =>
    deprecated === undefined ? [] : [[operationId, deprecated] as const],
  ),
);

/** Writes the counted use of tokens twice a minute, and what is left when the process stops. */
@Injectable()
class UsageWriter implements OnApplicationBootstrap, OnModuleDestroy {
  readonly #recorder: UsageRecorder;
  #timer: NodeJS.Timeout | undefined;

  constructor(recorder: UsageRecorder) {
    this.#recorder = recorder;
  }

  onApplicationBootstrap(): void {
    this.#timer = setInterval(() => void this.#recorder.flush(), FLUSH_MS);
    this.#timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.#timer);
    await this.#recorder.flush();
  }
}

const namesProvider = {
  provide: ApiTokenNames,
  inject: [UnitOfWork],
  useFactory: (units: UnitOfWork) => new ApiTokenNames(() => new PostgresApiTokens(units.scope)),
};

/** The apps module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [BillingModule, IdentityModule],
  controllers: [ApiTokensController],
  providers: [
    namesProvider,
    {
      provide: ApiTokens,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, EntitlementsService],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        entitlements: EntitlementsService,
      ) =>
        new ApiTokens(
          {
            clock,
            ids,
            secrets,
            tokens: () => new PostgresApiTokens(units.scope),
            assertIncluded: (storeId) => entitlements.assertFeature(storeId, 'api.access'),
          },
          DEPRECATIONS,
        ),
    },
    {
      provide: ApiTokenAccess,
      inject: [CLOCK, UnitOfWork, EntitlementsService],
      useFactory: (clock: Clock, units: UnitOfWork, entitlements: EntitlementsService) =>
        new ApiTokenAccess({
          clock,
          hash: secrets.hash,
          find: (storeId, tokenHash) =>
            units.run({ storeId, actor: { kind: 'system', task: 'api-token' } }, () =>
              new PostgresApiTokens(units.scope).working(tokenHash, clock.now()),
            ),
          assertIncluded: (storeId) => entitlements.assertFeature(storeId, 'api.access'),
        }),
    },
    {
      provide: UsageRecorder,
      inject: [CLOCK, UnitOfWork, LOGGER],
      useFactory: (clock: Clock, units: UnitOfWork, logger: Logger) =>
        new UsageRecorder(
          clock,
          (storeId, { rows, lastUsed }) =>
            units.run({ storeId, actor: { kind: 'system', task: 'api-token-usage' } }, () =>
              new PostgresApiTokens(units.scope).addUsage(rows, lastUsed),
            ),
          oncePerMinute(clock, (error) => {
            logger.warn(
              { event: 'apps.usage_not_written', err: error },
              'The use of API tokens could not be written; it is tried again',
            );
          }),
        ),
    },
    UsageWriter,
    {
      provide: API_CLIENTS,
      inject: [ApiTokenAccess, UsageRecorder],
      useFactory: (access: ApiTokenAccess, usage: UsageRecorder) => new TokenClients(access, usage),
    },
  ],
  exports: [ApiTokenNames, ApiTokenAccess, API_CLIENTS],
})
export class AppsModule {}

/** The apps module of the worker: the audit log's export names the tokens. */
@Module({ providers: [namesProvider], exports: [ApiTokenNames] })
export class AppsWorkerModule {}
