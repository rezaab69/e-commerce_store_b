import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { parseKeyRing } from '@sb/contracts/signed-token';
import type { Clock, IdGenerator } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';

import type { ApiEnv } from '../../env.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { oncePerMinute } from '../../runtime/logging/throttled-report.ts';
import { DomPurifyRichTextSanitizer } from '../../runtime/security/rich-text.ts';
import { RandomSecretTokens } from '../../runtime/security/secret-tokens.ts';
import { API_ENV, CLOCK, DATABASE, ID_GENERATOR, LOGGER, VALKEY } from '../../runtime/tokens.ts';
import { BillingModule, EntitlementsService, UsageMeters } from '../billing/index.ts';
import { IdentityModule } from '../identity/index.ts';
import {
  LaunchChecks,
  Partners,
  ProvisioningSteps,
  StoreDirectory,
  TenancyModule,
} from '../tenancy/index.ts';
import { PreviewLinks } from './application/preview-links.ts';
import { PreviewSessions } from './application/preview-sessions.ts';
import { SavedSections } from './application/saved-sections.ts';
import { ShownThemes } from './application/shown-themes.ts';
import { ThemeSubmissions } from './application/submissions.ts';
import { ThemeUseCases } from './application/themes.ts';
import { previewLinksOf } from './infrastructure/postgres-preview-links.ts';
import { savedSectionsOf } from './infrastructure/postgres-saved-sections.ts';
import { PostgresSubmissions } from './infrastructure/postgres-submissions.ts';
import { themeRepositoryOf } from './infrastructure/postgres-theme-repository.ts';
import { EntitlementThemeLimits, OutboxThemeEvents } from './infrastructure/theme-adapters.ts';
import { PostgresThemeCatalog } from './infrastructure/theme-catalog.ts';
import { ValkeyThemePresence } from './infrastructure/valkey-theme-presence.ts';
import { SavedSectionsController } from './interface/saved-sections.controller.ts';
import { ThemeSubmissionsController } from './interface/theme-submissions.controller.ts';
import { ThemesController } from './interface/themes.controller.ts';
import { PREVIEW_SESSIONS, THEME_PRESENCE_STORE, THEME_USE_CASES } from './themes.tokens.ts';

/** Installs the default theme in every new store while it is provisioned (P3.2.3). */
@Injectable()
class ThemeRegistrations implements OnModuleInit {
  readonly #useCases: ThemeUseCases;
  readonly #units: UnitOfWork;
  readonly #steps: ProvisioningSteps;
  readonly #checks: LaunchChecks;

  constructor(
    @Inject(THEME_USE_CASES) useCases: ThemeUseCases,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(ProvisioningSteps) steps: ProvisioningSteps,
    @Inject(LaunchChecks) checks: LaunchChecks,
  ) {
    this.#checks = checks;
    this.#useCases = useCases;
    this.#units = units;
    this.#steps = steps;
  }

  onModuleInit(): void {
    // The setup guide's "make it look like yours" (TEN-008).
    this.#checks.suggest('theme', () => themeRepositoryOf(this.#units)().hasRevisions());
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
  imports: [IdentityModule, TenancyModule, BillingModule],
  controllers: [ThemesController, SavedSectionsController, ThemeSubmissionsController],
  providers: [
    catalogProvider,
    {
      provide: THEME_USE_CASES,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork, PostgresThemeCatalog, EntitlementsService, LOGGER],
      useFactory: (
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        catalog: PostgresThemeCatalog,
        entitlements: EntitlementsService,
        logger: Logger,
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
          onFailedUpdate: (failure) => {
            logger.error(
              { event: 'themes.update_failed', ...failure },
              'A theme’s migrations left a design that its new version does not accept',
            );
          },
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
    {
      provide: PreviewLinks,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        new PreviewLinks({
          clock,
          ids,
          tokens: new RandomSecretTokens(),
          themes: themeRepositoryOf(units),
          links: previewLinksOf(units),
        }),
    },
    {
      provide: SavedSections,
      inject: [CLOCK, ID_GENERATOR, UnitOfWork],
      useFactory: (clock: Clock, ids: IdGenerator, units: UnitOfWork) =>
        new SavedSections({ clock, ids, saved: savedSectionsOf(units) }),
    },
    {
      provide: THEME_PRESENCE_STORE,
      inject: [VALKEY, CLOCK, LOGGER],
      useFactory: (valkey: Redis, clock: Clock, logger: Logger) =>
        new ValkeyThemePresence(
          valkey,
          clock,
          oncePerMinute(clock, (error) => {
            logger.warn(
              { event: 'themes.presence_unavailable', err: error },
              'Valkey is unreachable: the editor does not say who else has a theme open',
            );
          }),
        ),
    },
    {
      provide: ThemeSubmissions,
      inject: [
        DATABASE,
        CLOCK,
        ID_GENERATOR,
        UnitOfWork,
        PostgresThemeCatalog,
        StoreDirectory,
        Partners,
      ],
      useFactory: (
        db: RuntimeDatabase,
        clock: Clock,
        ids: IdGenerator,
        units: UnitOfWork,
        catalog: PostgresThemeCatalog,
        stores: StoreDirectory,
        partners: Partners,
      ) => {
        // The TypeScript parser comes with it: only a process that gets a submission loads it.
        const checker = () => import('@sb/theme-check');
        return new ThemeSubmissions({
          submissions: new PostgresSubmissions(db, units),
          clock,
          ids,
          partnerOf: async (storeId) => {
            if (!(await stores.isDevelopment(storeId))) return null;
            const organizationId = await stores.organizationOf(storeId);
            if (organizationId === null) return null;
            const developer = (await partners.developers([organizationId])).get(organizationId);
            return developer?.isPartner === true ? organizationId : null;
          },
          isShipped: async (slug) => (await catalog.bySlug(slug)) !== null,
          slugOf: async (files) => (await checker()).themeSlugOf(files),
          check: async (files, previous) => {
            const { checkTheme, issuePlace, issueText } = await checker();
            const report = checkTheme(files, previous);
            const errors = report.issues.map((issue) => ({
              path: issuePlace(issue),
              code: issue.code,
              message: issueText(issue),
            }));
            return { ...report, errors };
          },
        });
      },
    },
    shownThemesProvider,
    ThemeRegistrations,
  ],
  exports: [PreviewLinks, ShownThemes],
})
export class ThemesModule {
  constructor(@Inject(UsageMeters) meters: UsageMeters, @Inject(UnitOfWork) units: UnitOfWork) {
    const themes = themeRepositoryOf(units);
    meters.register('themes.max_instances', () => themes().count());
  }
}

/** The themes module of the worker: emails take the look of the published theme (P4-WP10). */
@Module({
  providers: [catalogProvider, shownThemesProvider],
  exports: [ShownThemes],
})
export class ThemesWorkerModule {}
