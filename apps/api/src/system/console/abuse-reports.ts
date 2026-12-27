// Reports of abuse (P7.4.5; PLT-003; security §14): what somebody says a store does wrong, taken by
// one of the staff and decided with a reason. Deciding to suspend or close does it in the same
// transaction (`ConsoleChanges`).
import type { AbuseReport } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { abuseReports, domains, type RuntimeDatabase, stores, users } from '@sb/db';
import { and, asc, desc, eq, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { z } from 'zod';

import type { ControlTransaction } from '../../runtime/database/control-transaction.ts';
import { keysetAfter } from '../../runtime/database/keyset.ts';

type ReportBody = z.output<typeof AbuseReport>;
export type ReportStatus = ReportBody['status'];
export type ReportOutcome = NonNullable<ReportBody['outcome']>;

export interface ReportRecord {
  readonly id: Uuid;
  readonly store: {
    readonly id: Uuid;
    readonly name: string;
    readonly handle: string;
    readonly status: string;
  } | null;
  readonly category: ReportBody['category'];
  readonly url: string;
  readonly details: string;
  readonly reporterEmail: string | null;
  readonly source: ReportBody['source'];
  readonly filedBy: string | null;
  readonly status: ReportStatus;
  readonly assignedTo: string | null;
  readonly outcome: ReportOutcome | null;
  readonly resolution: string | null;
  readonly resolvedAt: Date | null;
  readonly createdAt: Date;
  readonly otherReports: number;
}

export interface NewReport {
  readonly id: Uuid;
  readonly category: ReportBody['category'];
  readonly url: string;
  readonly details: string;
  readonly reporterEmail: string | null;
  readonly source: 'staff' | 'public';
  /** Null when it came from the public form. */
  readonly filedBy: Uuid | null;
  readonly now: Date;
}

const filers = alias(users, 'filers');
const assignees = alias(users, 'assignees');

type Reader = Pick<RuntimeDatabase, 'select'>;

export class AbuseReports {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  /** What waits, oldest first; what is resolved, newest first. */
  async list(
    status: ReportStatus,
    after: { readonly at: Date; readonly id: Uuid } | null,
    limit: number,
  ): Promise<readonly ReportRecord[]> {
    const direction = status === 'resolved' ? 'desc' : 'asc';
    const order = direction === 'desc' ? desc : asc;
    return this.#select(
      this.#db,
      and(
        eq(abuseReports.status, status),
        keysetAfter(
          [abuseReports.createdAt, abuseReports.id],
          direction,
          after === null ? null : [after.at, after.id],
        ),
      ),
      limit,
      [order(abuseReports.createdAt), order(abuseReports.id)],
    );
  }

  async find(id: Uuid, reader: Reader = this.#db): Promise<ReportRecord | null> {
    const [found] = await this.#select(reader, eq(abuseReports.id, id), 1, [asc(abuseReports.id)]);
    return found ?? null;
  }

  /** The store is that of the address's hostname, if it is one of the platform's. */
  async file(tx: ControlTransaction, { now, ...report }: NewReport): Promise<Uuid | null> {
    const [store] = await tx
      .select({ id: domains.storeId })
      .from(domains)
      .where(
        and(
          eq(domains.hostname, new URL(report.url).hostname),
          eq(domains.verificationStatus, 'verified'),
        ),
      );
    await tx.insert(abuseReports).values({
      ...report,
      storeId: store?.id ?? null,
      status: 'open',
      createdAt: now,
      updatedAt: now,
    });
    return store === undefined ? null : (store.id as Uuid);
  }

  /** Whether there is such a report. */
  async take(tx: ControlTransaction, id: Uuid, staffId: Uuid, now: Date): Promise<boolean> {
    const taken = await tx
      .update(abuseReports)
      .set({
        status: 'reviewing',
        assignedTo: staffId,
        outcome: null,
        resolution: null,
        resolvedAt: null,
        updatedAt: now,
      })
      .where(eq(abuseReports.id, id))
      .returning({ id: abuseReports.id });
    return taken.length > 0;
  }

  /** `false` when somebody decided it in the meantime. */
  async resolve(
    tx: ControlTransaction,
    id: Uuid,
    decision: {
      readonly outcome: ReportOutcome;
      readonly resolution: string;
      readonly staffId: Uuid;
      readonly now: Date;
    },
  ): Promise<boolean> {
    const { now, outcome, resolution, staffId } = decision;
    const resolved = await tx
      .update(abuseReports)
      .set({
        status: 'resolved',
        assignedTo: staffId,
        outcome,
        resolution,
        resolvedAt: now,
        updatedAt: now,
      })
      .where(and(eq(abuseReports.id, id), sql`${abuseReports.status} <> 'resolved'`))
      .returning({ id: abuseReports.id });
    return resolved.length > 0;
  }

  async #select(
    reader: Reader,
    where: SQL | undefined,
    limit: number,
    order: SQL[],
  ): Promise<readonly ReportRecord[]> {
    const rows = await reader
      .select({
        report: abuseReports,
        store: { id: stores.id, name: stores.name, handle: stores.handle, status: stores.status },
        filedBy: filers.email,
        assignedTo: assignees.email,
        // Drizzle's `$count` would lose the alias, without which the table is compared with itself.
        otherReports: sql<number>`(
          SELECT count(*)::int FROM ${abuseReports} others
           WHERE others.store_id = ${abuseReports.storeId} AND others.id <> ${abuseReports.id})`,
      })
      .from(abuseReports)
      .leftJoin(stores, eq(stores.id, abuseReports.storeId))
      .leftJoin(filers, eq(filers.id, abuseReports.filedBy))
      .leftJoin(assignees, eq(assignees.id, abuseReports.assignedTo))
      .where(where)
      .orderBy(...order)
      .limit(limit);
    return rows.map(({ assignedTo, filedBy, otherReports, report, store }) => ({
      id: report.id as Uuid,
      store: store === null ? null : { ...store, id: store.id as Uuid },
      category: report.category,
      url: report.url,
      details: report.details,
      reporterEmail: report.reporterEmail,
      source: report.source,
      filedBy,
      status: report.status,
      assignedTo,
      outcome: report.outcome,
      resolution: report.resolution,
      resolvedAt: report.resolvedAt,
      createdAt: report.createdAt,
      otherReports,
    }));
  }
}
