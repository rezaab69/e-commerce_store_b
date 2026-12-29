// `platform.apps` (data model §3), through the runtime role.
import { isApiTokenPermission } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { apps, type RuntimeDatabase } from '@sb/db';
import { and, asc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';

import { recordPlatformAudit } from '../../../runtime/audit/audit-log.ts';
import {
  asControlTransaction,
  type ControlTransaction,
} from '../../../runtime/database/control-transaction.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  AppAuditEntry,
  AppRecord,
  AppRegistry,
  AppRepository,
} from '../application/app-ports.ts';

function appOf(row: typeof apps.$inferSelect): AppRecord {
  const { eventsUrl, previousSecretEncrypted, previousSecretExpiresAt, previousSecretKeyId } = row;
  return {
    // Verified boundary: identifiers are UUIDs, and a check constraint lists the kinds.
    id: row.id as Uuid,
    organizationId: row.organizationId as Uuid,
    kind: row.kind as AppRecord['kind'],
    storeId: row.storeId as Uuid | null,
    name: row.name,
    // One that programs can no longer have is not asked for.
    permissions: row.permissions.filter(isApiTokenPermission),
    redirectUrls: row.redirectUrls,
    embedUrl: row.embedUrl,
    events: eventsUrl === null ? null : { url: eventsUrl, topics: row.eventTopics },
    secret: { ciphertext: row.secretEncrypted, keyId: row.secretKeyId },
    secretHint: row.secretHint,
    previousSecret:
      previousSecretEncrypted === null ||
      previousSecretKeyId === null ||
      previousSecretExpiresAt === null
        ? null
        : {
            ciphertext: previousSecretEncrypted,
            keyId: previousSecretKeyId,
            until: previousSecretExpiresAt,
          },
    createdBy: row.createdBy as Uuid,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function valuesOf(app: AppRecord) {
  return {
    name: app.name,
    permissions: [...app.permissions],
    redirectUrls: [...app.redirectUrls],
    embedUrl: app.embedUrl,
    eventsUrl: app.events?.url ?? null,
    eventTopics: [...(app.events?.topics ?? [])],
    secretEncrypted: app.secret.ciphertext,
    secretKeyId: app.secret.keyId,
    secretHint: app.secretHint,
    previousSecretEncrypted: app.previousSecret?.ciphertext ?? null,
    previousSecretKeyId: app.previousSecret?.keyId ?? null,
    previousSecretExpiresAt: app.previousSecret?.until ?? null,
    updatedAt: app.updatedAt,
  };
}

const alive = (condition: SQL): SQL | undefined => and(condition, isNull(apps.deletedAt));

class PostgresApps implements AppRepository {
  readonly #tx: ControlTransaction;

  constructor(tx: ControlTransaction) {
    this.#tx = tx;
  }

  async find(id: Uuid): Promise<AppRecord | null> {
    const [row] = await this.#tx
      .select()
      .from(apps)
      .where(alive(eq(apps.id, id)));
    return row === undefined ? null : appOf(row);
  }

  async findMany(ids: readonly Uuid[]): Promise<readonly AppRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.#tx
      .select()
      .from(apps)
      .where(alive(inArray(apps.id, [...ids])));
    return rows.map(appOf);
  }

  async listOf(organizationId: Uuid): Promise<readonly AppRecord[]> {
    const rows = await this.#tx
      .select()
      .from(apps)
      .where(alive(eq(apps.organizationId, organizationId)))
      .orderBy(asc(apps.createdAt), asc(apps.id));
    return rows.map(appOf);
  }

  async lock(organizationId: Uuid): Promise<void> {
    await this.#tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`apps:${organizationId}`}, 0))`,
    );
  }

  async insert(app: AppRecord): Promise<void> {
    const { createdAt, createdBy, id, kind, organizationId, storeId } = app;
    await this.#tx
      .insert(apps)
      .values({ ...valuesOf(app), id, organizationId, kind, storeId, createdBy, createdAt });
  }

  async update(app: AppRecord): Promise<void> {
    await this.#tx
      .update(apps)
      .set(valuesOf(app))
      .where(alive(eq(apps.id, app.id)));
  }

  async delete(id: Uuid, now: Date): Promise<void> {
    await this.#tx
      .update(apps)
      .set({ deletedAt: now, updatedAt: now })
      .where(alive(eq(apps.id, id)));
  }
}

export class PostgresAppRegistry implements AppRegistry {
  readonly #db: RuntimeDatabase;
  readonly #units: Pick<UnitOfWork, 'controlTransaction'>;

  constructor(db: RuntimeDatabase, units: Pick<UnitOfWork, 'controlTransaction'>) {
    this.#db = db;
    this.#units = units;
  }

  transaction<T>(
    work: (records: {
      readonly apps: AppRepository;
      readonly audit: (entry: AppAuditEntry) => Promise<void>;
    }) => Promise<T>,
  ): Promise<T> {
    const open = this.#units.controlTransaction();
    if (open !== undefined) return work(recordsIn(open));
    return this.#db.transaction((tx) => work(recordsIn(asControlTransaction(tx))));
  }
}

const recordsIn = (tx: ControlTransaction) => ({
  apps: new PostgresApps(tx),
  audit: (entry: AppAuditEntry) =>
    recordPlatformAudit(tx, {
      action: entry.action,
      actor: { type: 'user', id: entry.userId },
      resourceType: 'app',
      resourceId: entry.appId,
      summary: entry.summary,
      organizationId: entry.organizationId,
      storeId: null,
      occurredAt: entry.occurredAt,
    }),
});

/** The names of apps, the deleted ones included. */
export async function appNames(
  tx: ControlTransaction,
  ids: readonly Uuid[],
): Promise<ReadonlyMap<Uuid, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: apps.id, name: apps.name })
    .from(apps)
    .where(inArray(apps.id, [...ids]));
  return new Map(rows.map(({ id, name }) => [id as Uuid, name]));
}
