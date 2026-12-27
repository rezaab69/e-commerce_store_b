// The store's media (`tenant.media`, data model §4) and its storage-usage counter
// (`tenant.media_storage_usage`) through a tenant repository of the current unit of work, so the
// store filter and row-level security apply. A state change is a conditional update: it happens
// only from the state the use case expects, so racing requests and retried jobs change nothing
// twice. The counter changes in the same statement batch, inside the same transaction.
import type { Uuid } from '@sb/core';
import { media, mediaStorageUsage } from '@sb/db';
import { and, asc, gt, eq, inArray, isNotNull, isNull, ne, or, type SQL, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import type {
  MediaChanges,
  MediaListQuery,
  MediaRecord,
  MediaRepository,
  NewMedia,
  ReadyFacts,
} from '../application/ports.ts';
import type { FailureReason } from '../domain/upload-rules.ts';

type MediaRow = typeof media.$inferSelect;

function recordOf(row: MediaRow): MediaRecord {
  return {
    id: row.id as Uuid,
    kind: row.kind,
    status: row.status,
    failureReason: row.failureReason,
    storageKey: row.storageKey,
    mimeType: row.mimeType,
    byteSize: row.byteSize,
    width: row.width,
    height: row.height,
    alt: row.alt,
    focalPoint:
      row.focalX === null || row.focalY === null ? null : { x: row.focalX, y: row.focalY },
    checksum: row.checksum,
    placeholderColor: row.placeholderColor,
    filename: row.originalFilename,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}

/** `%`, `_` and `\` have no special meaning to `strpos`: the caller's text is searched as it is. */
function contains(column: SQL | typeof media.originalFilename, text: string): SQL {
  return sql`strpos(lower(${column}), lower(${text})) > 0`;
}

class PostgresMediaRepository extends TenantRepository implements MediaRepository {
  async insert(record: NewMedia): Promise<MediaRecord> {
    const [row] = await this.tx
      .insert(media)
      .values({
        id: record.id,
        storeId: this.storeId,
        kind: 'image',
        status: 'pending',
        storageKey: record.storageKey,
        mimeType: record.mimeType,
        byteSize: record.byteSize,
        originalFilename: record.filename,
        createdAt: record.createdAt,
        updatedAt: record.createdAt,
      })
      .returning();
    if (row === undefined) throw new Error('The media row was not inserted');
    return recordOf(row);
  }

  async find(id: Uuid): Promise<MediaRecord | null> {
    const [row] = await this.tx
      .select()
      .from(media)
      .where(this.#visible(eq(media.id, id)));
    return row === undefined ? null : recordOf(row);
  }

  async lock(id: Uuid): Promise<MediaRecord | null> {
    const [row] = await this.tx
      .select()
      .from(media)
      .where(this.#visible(eq(media.id, id)))
      .for('update');
    return row === undefined ? null : recordOf(row);
  }

  async findMany(ids: readonly Uuid[]): Promise<readonly MediaRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.tx
      .select()
      .from(media)
      .where(this.#visible(inArray(media.id, [...ids])));
    return rows.map(recordOf);
  }

  async readyAfter(after: Uuid | null, limit: number): Promise<readonly MediaRecord[]> {
    const rows = await this.tx
      .select()
      .from(media)
      .where(
        this.#visible(eq(media.status, 'ready'), after === null ? undefined : gt(media.id, after)),
      )
      .orderBy(asc(media.id))
      .limit(limit);
    return rows.map(recordOf);
  }

  async findReadyByChecksum(checksum: string): Promise<MediaRecord | null> {
    const [row] = await this.tx
      .select()
      .from(media)
      .where(this.#visible(eq(media.checksum, checksum), eq(media.status, 'ready')))
      .orderBy(asc(media.createdAt), asc(media.id))
      .limit(1);
    return row === undefined ? null : recordOf(row);
  }

  async lockReady(ids: readonly Uuid[]): Promise<readonly MediaRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.tx
      .select()
      .from(media)
      .where(
        this.#visible(
          inArray(media.id, [...ids]),
          eq(media.status, 'ready'),
          eq(media.kind, 'image'),
        ),
      )
      // One order for every locker, so that two of them never wait for each other.
      .orderBy(media.id)
      .for('share');
    return rows.map(recordOf);
  }

  async list(query: MediaListQuery): Promise<readonly MediaRecord[]> {
    const { field, direction } = query.sort;
    const sortColumn = field === 'createdAt' ? media.createdAt : media.originalFilename;
    const sort = [sortColumn, media.id];
    const rows = await this.tx
      .select()
      .from(media)
      .where(
        this.#visible(
          query.status === null ? undefined : eq(media.status, query.status),
          query.search === null
            ? undefined
            : or(
                contains(media.originalFilename, query.search),
                contains(sql`coalesce(${media.alt}, '')`, query.search),
              ),
          keysetAfter(
            sort,
            direction,
            query.after === null ? null : [query.after.value, query.after.id],
          ),
        ),
      )
      .orderBy(...keysetOrder(sort, direction))
      .limit(query.limit);
    return rows.map(recordOf);
  }

  async startProcessing(id: Uuid, now: Date): Promise<MediaRecord | null> {
    const [row] = await this.tx
      .update(media)
      .set({ status: 'processing', updatedAt: now, version: sql`${media.version} + 1` })
      .where(this.#visible(eq(media.id, id), eq(media.status, 'pending')))
      .returning();
    return row === undefined ? null : recordOf(row);
  }

  async finishReady(id: Uuid, facts: ReadyFacts, now: Date): Promise<boolean> {
    const [row] = await this.tx
      .update(media)
      .set({
        status: 'ready',
        mimeType: facts.mimeType,
        byteSize: facts.byteSize,
        width: facts.width,
        height: facts.height,
        checksum: facts.checksum,
        placeholderColor: facts.placeholderColor,
        updatedAt: now,
        version: sql`${media.version} + 1`,
      })
      .where(this.#visible(eq(media.id, id), eq(media.status, 'processing')))
      .returning({ byteSize: media.byteSize });
    if (row === undefined) return false;
    await this.#count(row.byteSize, 1, now);
    return true;
  }

  async finishFailed(id: Uuid, reason: FailureReason, now: Date): Promise<boolean> {
    const changed = await this.tx
      .update(media)
      .set({
        status: 'failed',
        failureReason: reason,
        updatedAt: now,
        version: sql`${media.version} + 1`,
      })
      .where(this.#visible(eq(media.id, id), eq(media.status, 'processing')))
      .returning({ id: media.id });
    return changed.length > 0;
  }

  async update(
    id: Uuid,
    changes: MediaChanges,
    expectedVersion: number,
    now: Date,
  ): Promise<MediaRecord | null> {
    const { focalPoint } = changes;
    const [row] = await this.tx
      .update(media)
      .set({
        ...(changes.alt === undefined ? {} : { alt: changes.alt }),
        ...(focalPoint === undefined
          ? {}
          : { focalX: focalPoint?.x ?? null, focalY: focalPoint?.y ?? null }),
        updatedAt: now,
        version: sql`${media.version} + 1`,
      })
      .where(this.#visible(eq(media.id, id), eq(media.version, expectedVersion)))
      .returning();
    return row === undefined ? null : recordOf(row);
  }

  async softDelete(id: Uuid, expectedVersion: number, now: Date): Promise<boolean> {
    const [row] = await this.tx
      .update(media)
      .set({ deletedAt: now, updatedAt: now, version: sql`${media.version} + 1` })
      .where(this.#visible(eq(media.id, id), eq(media.version, expectedVersion)))
      .returning({ status: media.status, byteSize: media.byteSize });
    if (row === undefined) return false;
    // Only ready media was counted.
    if (row.status === 'ready') await this.#count(-row.byteSize, -1, now);
    return true;
  }

  async cleanupCandidates(limit: number): Promise<readonly MediaRecord[]> {
    // The partial index `media_store_id_cleanup_idx` holds exactly these rows.
    const rows = await this.tx
      .select()
      .from(media)
      .where(
        and(this.ofStore(media.storeId), or(isNotNull(media.deletedAt), ne(media.status, 'ready'))),
      )
      .orderBy(media.updatedAt)
      .limit(limit);
    return rows.map(recordOf);
  }

  async usedBytes(): Promise<number> {
    const [ready] = await this.tx
      .select({ bytes: mediaStorageUsage.byteSize })
      .from(mediaStorageUsage)
      .where(this.ofStore(mediaStorageUsage.storeId));
    const [underWay] = await this.tx
      .select({ bytes: sql<string>`coalesce(sum(${media.byteSize}), 0)` })
      .from(media)
      .where(this.#visible(inArray(media.status, ['pending', 'processing'])));
    return (ready?.bytes ?? 0) + Number(underWay?.bytes ?? 0);
  }

  async removeAll(ids: readonly Uuid[]): Promise<void> {
    if (ids.length === 0) return;
    await this.tx
      .delete(media)
      .where(and(this.ofStore(media.storeId), inArray(media.id, [...ids])));
  }

  /** The store's media that is not deleted, with the given conditions. */
  #visible(...conditions: (SQL | undefined)[]): SQL | undefined {
    return and(this.ofStore(media.storeId), isNull(media.deletedAt), ...conditions);
  }

  /**
   * Moves the store's usage counter. The first ready file creates its row; a release only follows
   * a counted file, so it updates. (An upsert cannot release: PostgreSQL checks the proposed row,
   * negative, against the table's checks before it finds the conflict.)
   */
  async #count(bytes: number, files: number, now: Date): Promise<void> {
    const change = {
      byteSize: sql`${mediaStorageUsage.byteSize} + ${bytes}`,
      mediaCount: sql`${mediaStorageUsage.mediaCount} + ${files}`,
      updatedAt: now,
    };
    if (files < 0) {
      await this.tx
        .update(mediaStorageUsage)
        .set(change)
        .where(this.ofStore(mediaStorageUsage.storeId));
      return;
    }
    await this.tx
      .insert(mediaStorageUsage)
      .values({ storeId: this.storeId, byteSize: bytes, mediaCount: files, updatedAt: now })
      .onConflictDoUpdate({ target: mediaStorageUsage.storeId, set: change });
  }
}

/** The media repository of the current unit's store; outside a unit it throws. */
export function mediaRepositoryOf(units: UnitOfWork): () => MediaRepository {
  return () => new PostgresMediaRepository(units.scope);
}
