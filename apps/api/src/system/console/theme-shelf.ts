// What of the theme catalog stores are offered (P7.4.6; PLT-006). Themes and their versions arrive
// with a release of the platform (`PostgresThemeCatalog`); staff decide which may be added.
import { type AppError, appError, err, notFoundError, ok, type Result, type Uuid } from '@sb/core';
import { type RuntimeDatabase, themes, themeVersions } from '@sb/db';
import { and, asc, desc, eq, ne } from 'drizzle-orm';

import type { ControlTransaction } from '../../runtime/database/control-transaction.ts';

export interface ShelvedTheme {
  readonly id: Uuid;
  readonly slug: string;
  readonly name: string;
  readonly author: string;
  readonly status: 'available' | 'retired';
  readonly versions: readonly {
    readonly version: string;
    readonly status: 'released' | 'withdrawn';
    readonly releasedAt: Date;
  }[];
}

const NEEDED = appError('conflict', 'New stores start with this theme, so it has to be offered.', {
  meta: { reason: 'default_theme' },
});

export class ThemeShelf {
  readonly #db: RuntimeDatabase;
  readonly #defaultSlug: string;

  constructor(db: RuntimeDatabase, defaultSlug: string) {
    this.#db = db;
    this.#defaultSlug = defaultSlug;
  }

  async list(): Promise<readonly ShelvedTheme[]> {
    const rows = await this.#db.select().from(themes).orderBy(asc(themes.name)).limit(200);
    const versions = await this.#db
      .select({
        themeId: themeVersions.themeId,
        version: themeVersions.version,
        status: themeVersions.status,
        releasedAt: themeVersions.releasedAt,
      })
      .from(themeVersions)
      .orderBy(desc(themeVersions.releasedAt), desc(themeVersions.id))
      .limit(1_000);
    return rows.map(({ author, id, name, slug, status }) => ({
      id: id as Uuid,
      slug,
      name,
      author,
      status,
      versions: versions.flatMap(({ themeId, ...version }) => (themeId === id ? [version] : [])),
    }));
  }

  /** The slug, for the audit entry. */
  async setStatus(
    tx: ControlTransaction,
    id: Uuid,
    status: ShelvedTheme['status'],
    now: Date,
  ): Promise<Result<string, AppError>> {
    const theme = await this.#locked(tx, id);
    if (theme === undefined) return err(notFoundError('Theme'));
    if (status === 'retired' && theme.slug === this.#defaultSlug) return err(NEEDED);
    await tx.update(themes).set({ status, updatedAt: now }).where(eq(themes.id, id));
    return ok(theme.slug);
  }

  async setVersionStatus(
    tx: ControlTransaction,
    id: Uuid,
    version: string,
    status: ShelvedTheme['versions'][number]['status'],
  ): Promise<Result<string, AppError>> {
    const theme = await this.#locked(tx, id);
    if (theme === undefined) return err(notFoundError('Theme'));
    if (status === 'withdrawn' && theme.slug === this.#defaultSlug) {
      const others = await tx
        .select({ id: themeVersions.id })
        .from(themeVersions)
        .where(
          and(
            eq(themeVersions.themeId, id),
            ne(themeVersions.version, version),
            eq(themeVersions.status, 'released'),
          ),
        )
        .limit(1);
      if (others.length === 0) return err(NEEDED);
    }
    const changed = await tx
      .update(themeVersions)
      .set({ status })
      .where(and(eq(themeVersions.themeId, id), eq(themeVersions.version, version)))
      .returning({ id: themeVersions.id });
    return changed.length === 0 ? err(notFoundError('Theme version')) : ok(theme.slug);
  }

  async #locked(tx: ControlTransaction, id: Uuid): Promise<{ slug: string } | undefined> {
    const [theme] = await tx
      .select({ slug: themes.slug })
      .from(themes)
      .where(eq(themes.id, id))
      .for('update');
    return theme;
  }
}
