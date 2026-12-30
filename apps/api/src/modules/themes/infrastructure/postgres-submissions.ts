// `platform.theme_submissions` (data model §3), through the runtime role: what partners do. The
// review reads and decides in `system/console/theme-reviews.ts`.
import type { Uuid } from '@sb/core';
import { type RuntimeDatabase, themeSubmissions } from '@sb/db';
import type { ThemeManifest } from '@sb/theme-sdk/document';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  NewSubmission,
  SubmissionRecord,
  SubmissionRepository,
} from '../application/submissions.ts';

export class PostgresSubmissions implements SubmissionRepository {
  readonly #db: RuntimeDatabase;
  readonly #units: UnitOfWork;

  constructor(db: RuntimeDatabase, units: UnitOfWork) {
    this.#db = db;
    this.#units = units;
  }

  /** The store's request when there is one: a submission and its audit entry commit together. */
  get #client() {
    return this.#units.controlTransaction() ?? this.#db;
  }

  async acceptedManifest(organizationId: Uuid, slug: string): Promise<ThemeManifest | null> {
    const [row] = await this.#client
      .select({ manifest: themeSubmissions.manifest })
      .from(themeSubmissions)
      .where(
        and(
          eq(themeSubmissions.organizationId, organizationId),
          eq(themeSubmissions.slug, slug),
          eq(themeSubmissions.status, 'accepted'),
        ),
      )
      .orderBy(desc(themeSubmissions.createdAt), desc(themeSubmissions.id))
      .limit(1);
    // Verified boundary: the check read it as a manifest before it was stored.
    return row === undefined ? null : (row.manifest as ThemeManifest);
  }

  async isTakenByAnother(organizationId: Uuid, slug: string): Promise<boolean> {
    const [row] = await this.#client
      .select({ id: themeSubmissions.id })
      .from(themeSubmissions)
      .where(
        and(
          ne(themeSubmissions.organizationId, organizationId),
          eq(themeSubmissions.slug, slug),
          inArray(themeSubmissions.status, ['waiting', 'reviewing', 'accepted']),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async add({ now, ...submission }: NewSubmission): Promise<boolean> {
    const { id, manifest, name, organizationId, slug, version, files } = submission;
    await this.#client
      .update(themeSubmissions)
      .set({ status: 'replaced', updatedAt: now })
      .where(
        and(
          eq(themeSubmissions.organizationId, organizationId),
          eq(themeSubmissions.slug, slug),
          inArray(themeSubmissions.status, ['waiting', 'reviewing']),
        ),
      );
    const added = await this.#client
      .insert(themeSubmissions)
      .values({
        id,
        organizationId,
        slug,
        name,
        version,
        manifest,
        files,
        status: 'waiting',
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: themeSubmissions.id });
    return added.length > 0;
  }

  async ofOrganization(organizationId: Uuid, limit: number): Promise<readonly SubmissionRecord[]> {
    const rows = await this.#client
      .select({
        id: themeSubmissions.id,
        slug: themeSubmissions.slug,
        name: themeSubmissions.name,
        version: themeSubmissions.version,
        status: themeSubmissions.status,
        note: themeSubmissions.note,
        createdAt: themeSubmissions.createdAt,
        decidedAt: themeSubmissions.decidedAt,
      })
      .from(themeSubmissions)
      .where(eq(themeSubmissions.organizationId, organizationId))
      .orderBy(desc(themeSubmissions.createdAt), desc(themeSubmissions.id))
      .limit(limit);
    // Verified boundary: identifiers are UUIDs.
    return rows.map((row) => ({ ...row, id: row.id as Uuid }));
  }
}
