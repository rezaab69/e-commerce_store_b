// What admins oversee (P7.4.7; PLT-007): visits, the staff, the platform's audit log and its figures.
import type { PlatformMetric, PlatformRole } from '@sb/contracts';
import { PLATFORM_METRICS } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import {
  impersonations,
  platformAuditLogs,
  platformDailyMetrics,
  platformStaff,
  type RuntimeDatabase,
  stores,
  userMfa,
  users,
} from '@sb/db';
import { and, asc, desc, eq, gte, inArray, max } from 'drizzle-orm';

import { keysetAfter } from '../../runtime/database/keyset.ts';

export interface VisitRecord {
  readonly id: Uuid;
  readonly storeId: Uuid;
  readonly storeName: string;
  readonly staffEmail: string;
  readonly reason: string;
  readonly elevated: boolean;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly endedAt: Date | null;
}

export interface StaffRow {
  readonly userId: Uuid;
  readonly email: string;
  readonly name: string;
  readonly role: PlatformRole;
  readonly isActive: boolean;
  readonly hasMfa: boolean;
  readonly updatedAt: Date;
}

export interface PlatformAuditRecord {
  readonly id: Uuid;
  readonly occurredAt: Date;
  readonly actorType: string;
  readonly actorEmail: string | null;
  readonly action: string;
  readonly resourceId: string | null;
  readonly storeId: Uuid | null;
  readonly summary: Record<string, unknown>;
  readonly ip: string | null;
}

export interface MetricSeries {
  readonly metric: PlatformMetric;
  readonly currency: string | null;
  readonly points: readonly { readonly day: string; readonly value: number }[];
}

const VISIT_LIMIT = 50;

export class Oversight {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  /** With `staffUserId`, that person's alone. */
  async visits(filter: {
    readonly staffUserId: Uuid | null;
    readonly storeId: Uuid | null;
  }): Promise<readonly VisitRecord[]> {
    const { staffUserId, storeId } = filter;
    const rows = await this.#db
      .select({
        id: impersonations.id,
        storeId: impersonations.storeId,
        storeName: stores.name,
        staffEmail: users.email,
        reason: impersonations.reason,
        elevated: impersonations.elevated,
        createdAt: impersonations.createdAt,
        expiresAt: impersonations.expiresAt,
        endedAt: impersonations.endedAt,
      })
      .from(impersonations)
      .innerJoin(stores, eq(stores.id, impersonations.storeId))
      .innerJoin(users, eq(users.id, impersonations.staffUserId))
      .where(
        and(
          staffUserId === null ? undefined : eq(impersonations.staffUserId, staffUserId),
          storeId === null ? undefined : eq(impersonations.storeId, storeId),
        ),
      )
      .orderBy(desc(impersonations.createdAt), desc(impersonations.id))
      .limit(VISIT_LIMIT);
    return rows.map((row) => ({ ...row, id: row.id as Uuid, storeId: row.storeId as Uuid }));
  }

  async staff(): Promise<readonly StaffRow[]> {
    const rows = await this.#db
      .select({
        userId: users.id,
        email: users.email,
        name: users.name,
        role: platformStaff.role,
        isActive: platformStaff.isActive,
        mfaConfirmedAt: userMfa.confirmedAt,
        updatedAt: platformStaff.updatedAt,
      })
      .from(platformStaff)
      .innerJoin(users, eq(users.id, platformStaff.userId))
      .leftJoin(userMfa, eq(userMfa.userId, users.id))
      .orderBy(desc(platformStaff.isActive), asc(users.email))
      .limit(500);
    return rows.map(({ mfaConfirmedAt, ...row }) => ({
      ...row,
      userId: row.userId as Uuid,
      hasMfa: mfaConfirmedAt !== null,
    }));
  }

  async auditLog(
    filter: {
      readonly storeId: Uuid | null;
      readonly actorId: Uuid | null;
      readonly staffOnly: boolean;
    },
    after: { readonly at: Date; readonly id: Uuid } | null,
    limit: number,
  ): Promise<readonly PlatformAuditRecord[]> {
    const { actorId, staffOnly, storeId } = filter;
    const log = platformAuditLogs;
    const rows = await this.#db
      .select({
        id: log.id,
        occurredAt: log.occurredAt,
        actorType: log.actorType,
        actorEmail: users.email,
        action: log.action,
        resourceId: log.resourceId,
        storeId: log.storeId,
        summary: log.summary,
        ip: log.ip,
      })
      .from(log)
      .leftJoin(users, eq(users.id, log.actorId))
      .where(
        and(
          keysetAfter(
            [log.occurredAt, log.id],
            'desc',
            after === null ? null : [after.at, after.id],
          ),
          storeId === null ? undefined : eq(log.storeId, storeId),
          actorId === null ? undefined : eq(log.actorId, actorId),
          // An operator at a terminal is the platform's as well.
          staffOnly ? inArray(log.actorType, ['staff', 'system']) : undefined,
        ),
      )
      .orderBy(desc(log.occurredAt), desc(log.id))
      .limit(limit);
    return rows.map((row) => ({
      ...row,
      id: row.id as Uuid,
      storeId: row.storeId as Uuid | null,
      // Verified boundary: runtime/audit writes JSON objects.
      summary: (row.summary ?? {}) as Record<string, unknown>,
    }));
  }

  /** Every figure from the day `from` on, each currency by itself, in the contract's order. */
  async metrics(
    from: string,
  ): Promise<{ readonly updatedAt: Date | null; readonly series: readonly MetricSeries[] }> {
    const table = platformDailyMetrics;
    const rows = await this.#db
      .select()
      .from(table)
      .where(gte(table.day, from))
      .orderBy(asc(table.currencyCode), asc(table.day));
    const [last] = await this.#db.select({ at: max(table.updatedAt) }).from(table);
    const series = PLATFORM_METRICS.flatMap((metric) => {
      const own = rows.filter((row) => row.metric === metric);
      return [...new Set(own.map(({ currencyCode }) => currencyCode))].map((code) => ({
        metric,
        currency: code === '' ? null : code,
        points: own
          .filter(({ currencyCode }) => currencyCode === code)
          .map(({ day, value }) => ({ day, value })),
      }));
    });
    return { updatedAt: last?.at ?? null, series };
  }
}
