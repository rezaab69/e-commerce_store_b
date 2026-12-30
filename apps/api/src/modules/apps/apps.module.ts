import {
  type FactoryProvider,
  Injectable,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type Deprecation, ROUTE_CONTRACTS } from '@sb/contracts';
import { type Clock, type IdGenerator, invariant, type Uuid } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { oncePerMinute } from '../../runtime/logging/throttled-report.ts';
import type { SecretBox } from '../../runtime/security/key-management.ts';
import { ProgramAccess } from '../../runtime/tenant/program-access.ts';
import {
  API_CLIENTS,
  API_ENV,
  CLOCK,
  DATABASE,
  ID_GENERATOR,
  LOGGER,
  SECRET_BOX,
} from '../../runtime/tokens.ts';
import { BillingModule, EntitlementsService } from '../billing/index.ts';
import { IdentityModule } from '../identity/index.ts';
import { Partners, StoreDirectory, TenancyModule } from '../tenancy/index.ts';
import { AppConsents } from './application/app-consent.ts';
import { AppExtensions } from './application/app-extensions.ts';
import { AppGrants, permissionsOf } from './application/app-grants.ts';
import { AppInstallations } from './application/app-installations.ts';
import { AppListeners } from './application/app-listeners.ts';
import { AppListings } from './application/app-listings.ts';
import type { AppDependencies, AppRegistry } from './application/app-ports.ts';
import { ApiTokenNames, ApiTokens } from './application/api-tokens.ts';
import { ApiTokenAccess } from './application/token-access.ts';
import { OrganizationApps } from './application/organization-apps.ts';
import { UsageRecorder } from './application/usage-recorder.ts';
import { appEvents, appSecrets, programSecrets } from './infrastructure/app-adapters.ts';
import { PostgresApiTokens } from './infrastructure/postgres-api-tokens.ts';
import {
  PostgresAppCodes,
  PostgresAppTokens,
  PostgresInstallations,
} from './infrastructure/postgres-app-installations.ts';
import { appNames, PostgresAppRegistry } from './infrastructure/postgres-apps.ts';
import { ApiTokensController } from './interface/api-tokens.controller.ts';
import { AppInstallationsController } from './interface/app-installations.controller.ts';
import { AppListingsController } from './interface/app-listings.controller.ts';
import { OAuthController } from './interface/oauth.controller.ts';
import { OrganizationAppsController } from './interface/organization-apps.controller.ts';
import { TokenClients } from './interface/token-clients.ts';

const APP_REGISTRY = Symbol('APP_REGISTRY');
const APP_DEPENDENCIES = Symbol('APP_DEPENDENCIES');

const FLUSH_MS = 30_000;

const secrets = { ...programSecrets, create: () => programSecrets.create('sbt_') };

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

/** What both processes build the same way. */
const sharedProviders: FactoryProvider[] = [
  {
    provide: APP_REGISTRY,
    inject: [DATABASE, UnitOfWork],
    useFactory: (db: RuntimeDatabase, units: UnitOfWork) => new PostgresAppRegistry(db, units),
  },
  {
    provide: ApiTokenNames,
    inject: [UnitOfWork],
    useFactory: (units: UnitOfWork) =>
      new ApiTokenNames(
        (ids) => new PostgresApiTokens(units.scope).names(ids),
        (ids) => installationNames(units, ids),
      ),
  },
];

const isPartner = (partners: Partners) => async (organizationId: Uuid) =>
  (await partners.developers([organizationId])).get(organizationId)?.isPartner === true;

/** An app keeps its name here after it is uninstalled, and after its maker deletes it. */
async function installationNames(
  units: UnitOfWork,
  ids: readonly Uuid[],
): Promise<ReadonlyMap<Uuid, string>> {
  const installations = await new PostgresInstallations(units.scope).everyOne(ids);
  const transaction = units.controlTransaction();
  invariant(transaction !== undefined, 'Names are asked for in a unit of work');
  const names = await appNames(
    transaction,
    installations.map(({ appId }) => appId),
  );
  return new Map(
    installations.flatMap(({ appId, id }) => {
      const name = names.get(appId);
      return name === undefined ? [] : [[id, name] as const];
    }),
  );
}

/** The apps module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [BillingModule, IdentityModule, TenancyModule],
  controllers: [
    ApiTokensController,
    AppInstallationsController,
    AppListingsController,
    OAuthController,
    OrganizationAppsController,
  ],
  providers: [
    ...sharedProviders,
    {
      provide: APP_DEPENDENCIES,
      inject: [
        CLOCK,
        ID_GENERATOR,
        UnitOfWork,
        SECRET_BOX,
        APP_REGISTRY,
        EntitlementsService,
        StoreDirectory,
        Partners,
      ],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        box: SecretBox,
        registry: AppRegistry,
        entitlements: EntitlementsService,
        stores: StoreDirectory,
        partners: Partners,
      ): AppDependencies => ({
        clock,
        ids,
        registry,
        secrets: appSecrets(box),
        installations: () => new PostgresInstallations(units.scope),
        codes: () => new PostgresAppCodes(units.scope),
        tokens: () => new PostgresAppTokens(units.scope),
        assertIncluded: (storeId) => entitlements.assertFeature(storeId, 'api.access'),
        organizationOf: (storeId) => stores.organizationOf(storeId),
        developers: (organizationIds) => partners.developers(organizationIds),
        announce: appEvents(units, clock),
      }),
    },
    {
      provide: OrganizationApps,
      inject: [APP_DEPENDENCIES, Partners],
      useFactory: (deps: AppDependencies, partners: Partners) =>
        new OrganizationApps({ ...deps, isPartner: isPartner(partners) }),
    },
    {
      provide: AppListings,
      inject: [APP_DEPENDENCIES, Partners],
      useFactory: (deps: AppDependencies, partners: Partners) =>
        new AppListings({ ...deps, isPartner: isPartner(partners) }),
    },
    {
      provide: AppConsents,
      inject: [APP_DEPENDENCIES],
      useFactory: (deps: AppDependencies) => new AppConsents(deps),
    },
    {
      provide: AppExtensions,
      inject: [APP_DEPENDENCIES],
      useFactory: (deps: AppDependencies) => new AppExtensions(deps),
    },
    {
      provide: AppInstallations,
      inject: [APP_DEPENDENCIES, API_ENV],
      useFactory: (deps: AppDependencies, env: ApiEnv) =>
        new AppInstallations(deps, env.ADMIN_URL.replace(/\/+$/, '')),
    },
    {
      provide: AppGrants,
      inject: [APP_DEPENDENCIES, UnitOfWork],
      useFactory: (deps: AppDependencies, units: UnitOfWork) =>
        new AppGrants(deps, (storeId, work) =>
          units.run({ storeId, actor: { kind: 'system', task: 'app-token' } }, work),
        ),
    },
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
      inject: [CLOCK, UnitOfWork, EntitlementsService, APP_REGISTRY, ProgramAccess],
      useFactory: (
        clock: Clock,
        units: UnitOfWork,
        entitlements: EntitlementsService,
        registry: AppRegistry,
        programs: ProgramAccess,
      ) => {
        const access = new ApiTokenAccess({
          clock,
          hash: secrets.hash,
          find: (storeId, tokenHash) =>
            units.run({ storeId, actor: { kind: 'system', task: 'api-token' } }, () =>
              new PostgresApiTokens(units.scope).working(tokenHash, clock.now()),
            ),
          findApp: (storeId, tokenHash) =>
            units.run({ storeId, actor: { kind: 'system', task: 'app-token' } }, async () => {
              const tokens = new PostgresAppTokens(units.scope);
              const found = await tokens.working(tokenHash, clock.now());
              if (found === null) return null;
              const { installation } = found;
              const app = await registry.transaction(({ apps }) => apps.find(installation.appId));
              if (app === null) return null;
              const permissions = permissionsOf(installation, app);
              return { installationId: installation.id, kind: app.kind, permissions };
            }),
          assertIncluded: (storeId) => entitlements.assertFeature(storeId, 'api.access'),
        });
        programs.register(access);
        return access;
      },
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
  exports: [ApiTokenNames, ApiTokenAccess, API_CLIENTS, AppExtensions],
})
export class AppsModule {}

/** The apps module of the worker: names for the audit log's export, and where apps hear of events. */
@Module({
  providers: [
    ...sharedProviders,
    {
      provide: AppListeners,
      inject: [CLOCK, UnitOfWork, SECRET_BOX, APP_REGISTRY],
      useFactory: (clock: Clock, units: UnitOfWork, box: SecretBox, registry: AppRegistry) =>
        new AppListeners({
          clock,
          registry,
          secrets: appSecrets(box),
          installations: () => new PostgresInstallations(units.scope),
        }),
    },
  ],
  exports: [ApiTokenNames, AppListeners],
})
export class AppsWorkerModule {}
