// The theme catalog (P3.2.2; data model §3; storefront §13). First-party themes ship with the
// platform's build: their packages (manifest and default templates) are part of this process. The
// first time a process needs the catalog, the registry sync records each theme and each version it
// ships in `platform.themes` and `theme_versions`, once, so a deploy that brings a new version
// registers it. Not at start-up: no module reads the database before its first request.
// Released versions are never changed: a version already recorded with another manifest is
// reported and left as it is; its theme needs a new version. Documents are validated against the
// packages this process ships, the same ones the storefront renders with.
import { isDeepStrictEqual } from 'node:util';

import { type Clock, invariant, type Uuid } from '@sb/core';
import { type RuntimeDatabase, themes, themeVersions } from '@sb/db';
import { ATELIER_THEME } from '@sb/theme-atelier/package';
import { BASE_THEME } from '@sb/theme-base/package';
import { BAZAAR_THEME } from '@sb/theme-bazaar/package';
import { BOUTIQUE_THEME } from '@sb/theme-boutique/package';
import { checkThemePackage, type ThemePackage } from '@sb/theme-sdk/document';
import { and, eq, inArray } from 'drizzle-orm';

import type { CatalogEntry, ThemeCatalog } from '../application/ports.ts';

/** The first-party themes this build of the platform ships (THM-001). */
const FIRST_PARTY_THEMES: readonly ThemePackage[] = Object.freeze([
  BASE_THEME,
  ATELIER_THEME,
  BAZAAR_THEME,
  BOUTIQUE_THEME,
]);

export interface ThemeCatalogOptions {
  readonly packages?: readonly ThemePackage[];
  /** Told about a released version whose manifest differs from the one shipped now. */
  readonly onChangedVersion?: (message: string) => void;
}

export class PostgresThemeCatalog implements ThemeCatalog {
  readonly #db: RuntimeDatabase;
  readonly #clock: Clock;
  readonly #packages: readonly ThemePackage[];
  readonly #onChangedVersion: (message: string) => void;
  #loading: Promise<readonly CatalogEntry[]> | null = null;

  constructor(db: RuntimeDatabase, clock: Clock, options: ThemeCatalogOptions = {}) {
    this.#db = db;
    this.#clock = clock;
    this.#packages = options.packages ?? FIRST_PARTY_THEMES;
    this.#onChangedVersion = options.onChangedVersion ?? (() => undefined);
    for (const pkg of this.#packages) {
      const checked = checkThemePackage(pkg);
      invariant(
        checked.ok,
        `Theme ${pkg.slug} ships invalid templates: ${JSON.stringify(checked.ok ? [] : checked.error)}`,
      );
    }
  }

  /** Records every theme and version this process ships; once, however often it is called. */
  sync(): Promise<readonly CatalogEntry[]> {
    this.#loading ??= this.#sync().catch((error: unknown) => {
      this.#loading = null;
      throw error;
    });
    return this.#loading;
  }

  entries(): Promise<readonly CatalogEntry[]> {
    return this.sync();
  }

  async offered(): Promise<readonly CatalogEntry[]> {
    const shipped = await this.sync();
    const rows = await this.#db
      .select({ themeId: themeVersions.themeId, version: themeVersions.version })
      .from(themeVersions)
      .innerJoin(themes, eq(themes.id, themeVersions.themeId))
      .where(and(eq(themes.status, 'available'), eq(themeVersions.status, 'released')));
    const released = new Set(rows.map(({ themeId, version }) => `${themeId}@${version}`));
    return shipped.flatMap((entry) => {
      const majors = entry.majors.filter(({ version }) => released.has(`${entry.id}@${version}`));
      return majors.length === 0 ? [] : [{ ...entry, majors }];
    });
  }

  async entry(themeId: Uuid): Promise<CatalogEntry | null> {
    return (await this.sync()).find(({ id }) => id === themeId) ?? null;
  }

  async bySlug(slug: string): Promise<CatalogEntry | null> {
    return (await this.sync()).find((entry) => entry.slug === slug) ?? null;
  }

  async #sync(): Promise<readonly CatalogEntry[]> {
    if (this.#packages.length === 0) return [];
    const now = this.#clock.now();
    await this.#db
      .insert(themes)
      .values(
        this.#packages.map((pkg) => ({
          slug: pkg.slug,
          name: pkg.name,
          author: pkg.author,
          status: 'available' as const,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing({ target: themes.slug });
    const rows = await this.#db
      .select({ id: themes.id, slug: themes.slug })
      .from(themes)
      .where(
        inArray(
          themes.slug,
          this.#packages.map(({ slug }) => slug),
        ),
      );
    // Verified boundary: identifiers are the UUIDs the database generated.
    const ids = new Map(rows.map(({ id, slug }) => [slug, id as Uuid]));

    // Two majors of a theme are shipped side by side (storefront §13): one entry, newest last.
    const entries = new Map<string, { -readonly [K in keyof CatalogEntry]: CatalogEntry[K] }>();
    for (const pkg of this.#packages) {
      const themeId = ids.get(pkg.slug);
      invariant(themeId !== undefined, `Theme ${pkg.slug} was recorded`);
      const { manifest, templates } = pkg;
      const inserted = await this.#db
        .insert(themeVersions)
        .values({
          themeId,
          version: manifest.version,
          major: manifest.major,
          manifest,
          defaultTemplates: templates,
          status: 'released',
          releasedAt: now,
        })
        .onConflictDoNothing({ target: [themeVersions.themeId, themeVersions.version] })
        .returning({ id: themeVersions.id });
      if (inserted.length === 0) await this.#compare(themeId, pkg);
      const entry = entries.get(pkg.slug) ?? {
        id: themeId,
        slug: pkg.slug,
        name: pkg.name,
        author: pkg.author,
        majors: [],
      };
      entry.majors = [
        ...entry.majors,
        {
          major: manifest.major,
          version: manifest.version,
          manifest,
          templates,
          migrations: pkg.migrations ?? {},
          locales: pkg.locales ?? {},
          defaultLocale: pkg.defaultLocale ?? 'en',
        },
      ].sort((a, b) => a.major - b.major);
      entries.set(pkg.slug, entry);
    }
    return Object.freeze([...entries.values()]);
  }

  async #compare(themeId: Uuid, pkg: ThemePackage): Promise<void> {
    const [stored] = await this.#db
      .select({
        manifest: themeVersions.manifest,
        defaultTemplates: themeVersions.defaultTemplates,
      })
      .from(themeVersions)
      .where(
        and(eq(themeVersions.themeId, themeId), eq(themeVersions.version, pkg.manifest.version)),
      );
    if (
      stored !== undefined &&
      (!isDeepStrictEqual(stored.manifest, JSON.parse(JSON.stringify(pkg.manifest))) ||
        !isDeepStrictEqual(stored.defaultTemplates, JSON.parse(JSON.stringify(pkg.templates))))
    ) {
      this.#onChangedVersion(
        `Theme ${pkg.slug} ${pkg.manifest.version} was released with another manifest or other ` +
          'default templates; the recorded version is kept. Give the theme a new version.',
      );
    }
  }
}
