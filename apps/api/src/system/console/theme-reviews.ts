// The review of partners' themes (P8.4.4; ADR-028, decision 3): what waits, the source with what
// changed since the version accepted before, and the decision.
import type { ThemeReview, ThemeReviewDetail } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { organizations, partners, type RuntimeDatabase, themeSubmissions, users } from '@sb/db';
import { and, asc, desc, eq, inArray, lt, or, type SQL } from 'drizzle-orm';
import type { z } from 'zod';

import type { ControlTransaction } from '../../runtime/database/control-transaction.ts';
import { keysetAfter } from '../../runtime/database/keyset.ts';
import { partnerOf } from './views.ts';

type ReviewBody = z.output<typeof ThemeReview>;
type ReviewFile = z.output<typeof ThemeReviewDetail>['files'][number];
type Files = Readonly<Record<string, string>>;

export interface ReviewRecord {
  readonly id: Uuid;
  readonly organizationId: Uuid;
  readonly slug: string;
  readonly name: string;
  readonly version: string;
  readonly status: ReviewBody['status'];
  readonly note: string | null;
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
  readonly partner: Omit<ReviewBody['partner'], 'organizationId'>;
  readonly assignedTo: string | null;
}

export interface ReviewedFiles {
  readonly previousVersion: string | null;
  readonly files: readonly ReviewFile[];
  readonly removedFiles: readonly string[];
}

const OPEN = ['waiting', 'reviewing'] as const;

/** The files with what became of each since the version before. */
export function compareFiles(
  files: Files,
  previous: Files | null,
): Pick<ReviewedFiles, 'files' | 'removedFiles'> {
  const before = previous ?? {};
  return {
    files: Object.entries(files)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([path, text]) => ({
        path,
        text,
        change: !Object.hasOwn(before, path) ? 'added' : before[path] === text ? 'same' : 'changed',
      })),
    removedFiles: Object.keys(before)
      .filter((path) => !Object.hasOwn(files, path))
      .sort(),
  };
}

export class ThemeReviews {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  /** What waits, oldest first; what is decided, newest first. */
  async list(
    status: ReviewBody['status'],
    after: { readonly at: Date; readonly id: Uuid } | null,
    limit: number,
  ): Promise<readonly ReviewRecord[]> {
    const direction = status === 'waiting' || status === 'reviewing' ? 'asc' : 'desc';
    const order = direction === 'desc' ? desc : asc;
    return this.#select(
      and(
        eq(themeSubmissions.status, status),
        keysetAfter(
          [themeSubmissions.createdAt, themeSubmissions.id],
          direction,
          after === null ? null : [after.at, after.id],
        ),
      ),
      limit,
      [order(themeSubmissions.createdAt), order(themeSubmissions.id)],
    );
  }

  async find(id: Uuid): Promise<ReviewRecord | null> {
    const [found] = await this.#select(eq(themeSubmissions.id, id), 1, []);
    return found ?? null;
  }

  async files({ createdAt, id, organizationId, slug }: ReviewRecord): Promise<ReviewedFiles> {
    const filesOf = { files: themeSubmissions.files, version: themeSubmissions.version };
    const [submitted] = await this.#db
      .select(filesOf)
      .from(themeSubmissions)
      .where(eq(themeSubmissions.id, id));
    const [previous] = await this.#db
      .select(filesOf)
      .from(themeSubmissions)
      .where(
        and(
          eq(themeSubmissions.organizationId, organizationId),
          eq(themeSubmissions.slug, slug),
          eq(themeSubmissions.status, 'accepted'),
          or(
            lt(themeSubmissions.createdAt, createdAt),
            and(eq(themeSubmissions.createdAt, createdAt), lt(themeSubmissions.id, id)),
          ),
        ),
      )
      .orderBy(desc(themeSubmissions.createdAt), desc(themeSubmissions.id))
      .limit(1);
    // Verified boundary: the contract of the submission checked them as text by path.
    return {
      previousVersion: previous?.version ?? null,
      ...compareFiles(
        (submitted?.files ?? {}) as Files,
        previous === undefined ? null : (previous.files as Files),
      ),
    };
  }

  /** `false` when it is decided or replaced. */
  async take(tx: ControlTransaction, id: Uuid, staffId: Uuid, now: Date): Promise<boolean> {
    const taken = await tx
      .update(themeSubmissions)
      .set({ status: 'reviewing', assignedTo: staffId, updatedAt: now })
      .where(and(eq(themeSubmissions.id, id), inArray(themeSubmissions.status, OPEN)))
      .returning({ id: themeSubmissions.id });
    return taken.length > 0;
  }

  /** `false` when it is decided or replaced. */
  async decide(
    tx: ControlTransaction,
    id: Uuid,
    decision: {
      readonly outcome: 'accepted' | 'returned';
      readonly note: string;
      readonly staffId: Uuid;
      readonly now: Date;
    },
  ): Promise<boolean> {
    const { note, now, outcome, staffId } = decision;
    const decided = await tx
      .update(themeSubmissions)
      .set({ status: outcome, note, assignedTo: staffId, decidedAt: now, updatedAt: now })
      .where(and(eq(themeSubmissions.id, id), inArray(themeSubmissions.status, OPEN)))
      .returning({ id: themeSubmissions.id });
    return decided.length > 0;
  }

  async #select(
    where: SQL | undefined,
    limit: number,
    order: SQL[],
  ): Promise<readonly ReviewRecord[]> {
    const rows = await this.#db
      .select({
        id: themeSubmissions.id,
        organizationId: themeSubmissions.organizationId,
        slug: themeSubmissions.slug,
        name: themeSubmissions.name,
        version: themeSubmissions.version,
        status: themeSubmissions.status,
        note: themeSubmissions.note,
        createdAt: themeSubmissions.createdAt,
        decidedAt: themeSubmissions.decidedAt,
        partnerName: partners.name,
        organizationName: organizations.name,
        contactEmail: partners.contactEmail,
        websiteUrl: partners.websiteUrl,
        assignedTo: users.email,
      })
      .from(themeSubmissions)
      .innerJoin(organizations, eq(organizations.id, themeSubmissions.organizationId))
      .leftJoin(partners, eq(partners.organizationId, themeSubmissions.organizationId))
      .leftJoin(users, eq(users.id, themeSubmissions.assignedTo))
      .where(where)
      .orderBy(...order)
      .limit(limit);
    return rows.map(({ contactEmail, organizationName, partnerName, websiteUrl, ...row }) => ({
      ...row,
      // Verified boundary: identifiers are UUIDs.
      id: row.id as Uuid,
      organizationId: row.organizationId as Uuid,
      partner: partnerOf({ contactEmail, organizationName, partnerName, websiteUrl }),
    }));
  }
}
