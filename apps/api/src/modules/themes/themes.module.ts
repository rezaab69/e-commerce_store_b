import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { parseKeyRing } from '@sb/contracts/signed-token';
import type { Clock, IdGenerator } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { DomPurifyRichTextSanitizer } from '../../runtime/security/rich-text.ts';
import { API_ENV, CLOCK, DATABASE, ID_GENERATOR, LOGGER } from '../../runtime/tokens.ts';
import { BillingModule, EntitlementsService } from '../billing/index.ts';
import { ProvisioningSteps, TenancyModule } from '../tenancy/index.ts';
import { PreviewSessions } from './application/preview-sessions.ts';
import { ShownThemes } from './application/shown-themes.ts';
import { ThemeUseCases } from './application/themes.ts';
import { themeRepositoryOf } from './infrastructure/postgres-theme-repository.ts';
import { EntitlementThemeLimits, OutboxThemeEvents } from './infrastructure/theme-adapters.ts';
import { PostgresThemeCatalog } from './infrastructure/theme-catalog.ts';
import { ThemesController } from './interface/themes.controller.ts';
import { PREVIEW_SESSIONS, THEME_USE_CASES } from './themes.tokens.ts';

/** Installs the default theme in every new store while it is provisioned (P3.2.3). */
@Injectable()
class ThemeRegistrations implements OnModuleInit {
  readonly #useCases: ThemeUseCases;
  readonly #units: UnitOfWork;
  readonly #steps: ProvisioningSteps;

  constructor(
    @Inject(THEME_USE_CASES) useCases: ThemeUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(ProvisioningSteps) steps: ProvisioningSteps,
  ) {
    this.#useCases = useCases;
    this.#units = units;
    this.#steps = steps;
  }

  onModuleInit(): void {
    this.#steps.register({
      key: 'default-theme',
      run: (store) =>
        this.#units.run(
          { storeId: store.id, actor: { kind: 'system', task: 'provisioning' } },
          async () => {
            await this.#useCases.provisionDefault();
          },
        ),
    });
  }
}

const catalogProvider = {
  provide: PostgresThemeCatalog,
  inject: [DATABASE, CLOCK, LOGGER],
  useFactory: (db: RuntimeDatabase, clock: Clock, logger: Logger) =>
    new PostgresThemeCatalog(db, clock, {
      onChangedVersion: (message) => {
        logger.warn({ event: 'themes.released_version_changed' }, message);
      },
    }),
};

const shownThemesProvider = {
  // The theme as shoppers see it (P3-WP3).
  provide: ShownThemes,
  inject: [UnitOfWork, PostgresThemeCatalog],
  useFactory: (units: UnitOfWork, catalog: PostgresThemeCatalog) =>
    new ShownThemes({ themes: themeRepositoryOf(units), catalog }),
};

/** The themes module; its responsibility is its row in system architecture §6.1. */
@Module({
  imports: [TenancyModule, BillingModule],
  controllers: [ThemesController],
  providers: [
    catalogProvider,
    {
      provide: THEME_USE_CASES,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, PostgresThemeCatalog, EntitlementsService],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        catalog: PostgresThemeCatalog,
        entitlements: EntitlementsService,
      ): ThemeUseCases => {
        const sanitizer = new DomPurifyRichTextSanitizer();
        return new ThemeUseCases({
          clock,
          ids,
          themes: themeRepositoryOf(units),
          catalog,
          limits: new EntitlementThemeLimits(entitlements),
          sanitize: (html) => sanitizer.sanitize(html),
          events: new OutboxThemeEvents(units),
        });
      },
    },
    {
      provide: PREVIEW_SESSIONS,
      inject: [API_ENV, CLOCK, UnitOfWork],
      useFactory: (env: ApiEnv, clock: Clock, units: UnitOfWork) =>
        new PreviewSessions({
          clock,
          themes: themeRepositoryOf(units),
          keys: parseKeyRing(env.PREVIEW_TOKEN_KEYS),
        }),
    },
    shownThemesProvider,
    ThemeRegistrations,
  ],
  exports: [ShownThemes],
})
export class ThemesModule {}

/** The themes module of the worker: emails take the look of the published theme (P4-WP10). */
@Module({
  providers: [catalogProvider, shownThemesProvider],
  exports: [ShownThemes],
})
export class ThemesWorkerModule {}
