// The review of the apps that partners want listed (P8.5.2; ADR-029): what waits, what the
// marketplace shows of the app now, the decision, and taking a listing down.
import type { AppReview } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { apps, appSubmissions, organizations, partners, type RuntimeDatabase, users } from '@sb/db';
import { and, asc, desc, eq, inArray, type SQL } from 'drizzle-orm';
import type { z } from 'zod';

import { listingOf, type ListingRecord } from '../../modules/apps/index.ts';
import type { ControlTransaction } from '../../runtime/database/control-transaction.ts';
import { keysetAfter } from '../../runtime/database/keyset.ts';
import { partnerOf } from './views.ts';

type ReviewBody = z.output<typeof AppReview>;

export interface AppReviewRecord {
  readonly listing: ListingRecord;
  readonly partner: Omit<ReviewBody['partner'], 'organizationId'>;
  readonly assignedTo: string | null;
}

const OPEN = ['waiting', 'reviewing'] as const;

export class AppReviews {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  /** What waits, oldest first; what is decided, newest first. */
  list(
    status: ReviewBody['status'],
    after: { readonly at: Date; readonly id: Uuid } | null,
    limit: number,
  ): Promise<readonly AppReviewRecord[]> {
    const direction = status === 'waiting' || status === 'reviewing' ? 'asc' : 'desc';
    const order = direction === 'desc' ? desc : asc;
    return this.#select(
      and(
        eq(appSubmissions.status, status),
        keysetAfter(
          [appSubmissions.createdAt, appSubmissions.id],
          direction,
          after === null ? null : [after.at, after.id],
        ),
      ),
      limit,
      [order(appSubmissions.createdAt), order(appSubmissions.id)],
    );
  }

  async find(id: Uuid): Promise<AppReviewRecord | null> {
    const [found] = await this.#select(eq(appSubmissions.id, id), 1, []);
    return found ?? null;
  }

  /** What the marketplace shows of the app. */
  async listed(appId: Uuid): Promise<ListingRecord | null> {
    const [row] = await this.#db
      .select()
      .from(appSubmissions)
      .where(and(eq(appSubmissions.appId, appId), eq(appSubmissions.status, 'accepted')));
    return row === undefined ? null : listingOf(row);
  }

  /** `false` when it is decided, replaced or taken back. */
  take(tx: ControlTransaction, id: Uuid, staffId: Uuid, now: Date): Promise<boolean> {
    return this.#change(tx, id, OPEN, {
      status: 'reviewing',
      assignedTo: staffId,
      updatedAt: now,
    });
  }

  /** `false` when it is decided, replaced or taken back. */
  async decide(
    tx: ControlTransaction,
    { listing: { appId, id } }: AppReviewRecord,
    decision: {
      readonly outcome: 'accepted' | 'returned';
      readonly note: string;
      readonly staffId: Uuid;
      readonly now: Date;
    },
  ): Promise<boolean> {
    const { note, now, outcome, staffId } = decision;
    if (outcome === 'accepted') {
      // The listing before makes room; when the decision comes too late, all of this is undone.
      await tx
        .update(appSubmissions)
        .set({ status: 'replaced', updatedAt: now })
        .where(and(eq(appSubmissions.appId, appId), eq(appSubmissions.status, 'accepted')));
    }
    return this.#change(tx, id, OPEN, {
      status: outcome,
      note,
      assignedTo: staffId,
      decidedAt: now,
      updatedAt: now,
    });
  }

  /** `false` when it is not the listing. With `stop`, the app itself ends, in every store. */
  async takeDown(
    tx: ControlTransaction,
    { listing: { appId, id } }: AppReviewRecord,
    { note, now, stop }: { readonly note: string; readonly now: Date; readonly stop: boolean },
  ): Promise<boolean> {
    const isDown = await this.#change(tx, id, ['accepted'], {
      status: 'withdrawn',
      note,
      updatedAt: now,
    });
    if (!isDown || !stop) return isDown;
    await tx
      .update(appSubmissions)
      .set({ status: 'withdrawn', updatedAt: now })
      .where(and(eq(appSubmissions.appId, appId), inArray(appSubmissions.status, OPEN)));
    await tx.update(apps).set({ deletedAt: now, updatedAt: now }).where(eq(apps.id, appId));
    return true;
  }

  async #change(
    tx: ControlTransaction,
    id: Uuid,
    from: readonly ReviewBody['status'][],
    values: Partial<typeof appSubmissions.$inferInsert>,
  ): Promise<boolean> {
    const changed = await tx
      .update(appSubmissions)
      .set(values)
      .where(and(eq(appSubmissions.id, id), inArray(appSubmissions.status, [...from])))
      .returning({ id: appSubmissions.id });
    return changed.length > 0;
  }

  async #select(
    where: SQL | undefined,
    limit: number,
    order: SQL[],
  ): Promise<readonly AppReviewRecord[]> {
    const rows = await this.#db
      .select({
        submission: appSubmissions,
        partnerName: partners.name,
        organizationName: organizations.name,
        contactEmail: partners.contactEmail,
        websiteUrl: partners.websiteUrl,
        assignedTo: users.email,
      })
      .from(appSubmissions)
      .innerJoin(organizations, eq(organizations.id, appSubmissions.organizationId))
      .leftJoin(partners, eq(partners.organizationId, appSubmissions.organizationId))
      .leftJoin(users, eq(users.id, appSubmissions.assignedTo))
      .where(where)
      .orderBy(...order)
      .limit(limit);
    return rows.map(({ assignedTo, submission, ...maker }) => ({
      listing: listingOf(submission),
      partner: partnerOf(maker),
      assignedTo,
    }));
  }
}
