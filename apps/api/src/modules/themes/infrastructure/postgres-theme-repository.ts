// The store's themes (`tenant.theme_instances`, `theme_templates`, `theme_revisions`; data model
// §8) through a tenant repository of the current unit of work, so the store filter and row-level
// security apply. Changes at an expected version are conditional updates (`… where version = $n`).
// Every publish locks the store's published row first; an edit locks its own row for share.
import type { Uuid } from '@sb/core';
import { themeInstances, themeRevisions, themeTemplates } from '@sb/db';
import { and, asc, count, eq, isNull, notInArray, sql } from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  CreatedPosition,
  InstanceRecord,
  JsonObject,
  LibraryInstance,
  NewInstance,
  RevisionRecord,
  TemplateRecord,
  ThemeRepository,
  ThemeSnapshot,
  ThemeState,
} from '../application/ports.ts';

type InstanceRow = typeof themeInstances.$inferSelect;
type TemplateRow = typeof themeTemplates.$inferSelect;

function instanceOf(row: InstanceRow): InstanceRecord {
  // Verified boundary: identifiers are the UUIDs the database holds, and settings the objects
  // this module wrote (a check constraint keeps them objects).
  return {
    id: row.id as Uuid,
    themeId: row.themeId as Uuid,
    major: row.themeMajor,
    name: row.name,
    role: row.role,
    workingCopyOf: row.workingCopyOf as Uuid | null,
    settings: row.settings as JsonObject,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function templateOf(row: TemplateRow): TemplateRecord {
  // Verified boundary: documents are the objects this module wrote.
  return {
    key: row.key,
    document: row.document as JsonObject,
    version: row.version,
    updatedAt: row.updatedAt,
  };
}

const LIBRARY_ORDER = [themeInstances.createdAt, themeInstances.id];
const HISTORY_ORDER = [themeRevisions.createdAt, themeRevisions.id];

/**
 * Whether the instance of the row has a working copy. The outer row's columns are qualified by
 * hand: a column of the selected table is written unqualified, and would name the subquery's own.
 */
const HAS_WORKING_COPY = sql<boolean>`exists (
  select 1 from ${themeInstances} as copy
   where copy.store_id = theme_instances.store_id and copy.working_copy_of = theme_instances.id
)`;

class PostgresThemeRepository extends TenantRepository implements ThemeRepository {
  #own(id: Uuid) {
    return and(this.ofStore(themeInstances.storeId), eq(themeInstances.id, id));
  }

  async list(after: CreatedPosition | null, limit: number): Promise<LibraryInstance[]> {
    const rows = await this.tx
      .select({ row: themeInstances, hasWorkingCopy: HAS_WORKING_COPY })
      .from(themeInstances)
      .where(
        and(
          this.ofStore(themeInstances.storeId),
          isNull(themeInstances.workingCopyOf),
          keysetAfter(LIBRARY_ORDER, 'asc', after === null ? null : [after.createdAt, after.id]),
        ),
      )
      .orderBy(...keysetOrder(LIBRARY_ORDER, 'asc'))
      .limit(limit);
    return rows.map(({ row, hasWorkingCopy }) => ({ ...instanceOf(row), hasWorkingCopy }));
  }

  async count(): Promise<number> {
    const [row] = await this.tx
      .select({ count: sql<number>`count(*)::int` })
      .from(themeInstances)
      .where(and(this.ofStore(themeInstances.storeId), isNull(themeInstances.workingCopyOf)));
    return row?.count ?? 0;
  }

  async find(id: Uuid): Promise<LibraryInstance | null> {
    const [found] = await this.tx
      .select({ row: themeInstances, hasWorkingCopy: HAS_WORKING_COPY })
      .from(themeInstances)
      .where(this.#own(id))
      .limit(1);
    return found === undefined
      ? null
      : { ...instanceOf(found.row), hasWorkingCopy: found.hasWorkingCopy };
  }

  async published(): Promise<InstanceRecord | null> {
    const [row] = await this.tx
      .select()
      .from(themeInstances)
      .where(and(this.ofStore(themeInstances.storeId), eq(themeInstances.role, 'published')))
      .limit(1);
    return row === undefined ? null : instanceOf(row);
  }

  async workingCopyOf(id: Uuid): Promise<InstanceRecord | null> {
    const [row] = await this.tx
      .select()
      .from(themeInstances)
      .where(and(this.ofStore(themeInstances.storeId), eq(themeInstances.workingCopyOf, id)))
      .limit(1);
    return row === undefined ? null : instanceOf(row);
  }

  async insert(instance: NewInstance): Promise<void> {
    await this.tx.insert(themeInstances).values({
      id: instance.id,
      storeId: this.storeId,
      themeId: instance.themeId,
      themeMajor: instance.major,
      name: instance.name,
      role: instance.role,
      settings: instance.settings,
      version: 1,
      createdAt: instance.now,
      updatedAt: instance.now,
    });
    if (instance.templates.length === 0) return;
    await this.tx.insert(themeTemplates).values(
      instance.templates.map(({ key, document }) => ({
        storeId: this.storeId,
        themeInstanceId: instance.id,
        key,
        document,
        version: 1,
        createdAt: instance.now,
        updatedAt: instance.now,
      })),
    );
  }

  async createWorkingCopy(of: InstanceRecord, id: Uuid, now: Date): Promise<InstanceRecord> {
    // The instance first, as a publish, a discard and a restore take it: a first change that waited
    // for the instance only once its copy was inserted could wait for one that waits for the copy.
    const [current] = await this.tx
      .select()
      .from(themeInstances)
      .where(this.#own(of.id))
      .for('key share');
    if (current === undefined) throw new Error(`Theme instance ${of.id} vanished`);
    // The partial unique index allows one working copy per instance: a concurrent first change
    // inserts nothing here and uses the copy the other one made.
    const [created] = await this.tx
      .insert(themeInstances)
      .values({
        id,
        storeId: this.storeId,
        themeId: of.themeId,
        themeMajor: of.major,
        name: of.name,
        role: 'draft',
        workingCopyOf: of.id,
        settings: current.settings,
        version: current.version,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({
        target: [themeInstances.storeId, themeInstances.workingCopyOf],
        where: sql`working_copy_of is not null`,
      })
      .returning();
    if (created === undefined) {
      const existing = await this.workingCopyOf(of.id);
      if (existing === null) throw new Error(`The working copy of ${of.id} vanished`);
      return existing;
    }
    await this.tx.execute(sql`
      insert into ${themeTemplates}
        (store_id, theme_instance_id, key, document, version, created_at, updated_at)
      select store_id, ${id}, key, document, version, ${now}, ${now}
        from ${themeTemplates}
       where store_id = ${this.storeId} and theme_instance_id = ${of.id}`);
    return instanceOf(created);
  }

  async rename(
    id: Uuid,
    expectedVersion: number,
    name: string,
    now: Date,
  ): Promise<InstanceRecord | null> {
    const [row] = await this.tx
      .update(themeInstances)
      .set({ name, version: sql`${themeInstances.version} + 1`, updatedAt: now })
      .where(and(this.#own(id), eq(themeInstances.version, expectedVersion)))
      .returning();
    return row === undefined ? null : instanceOf(row);
  }

  async deleteDraft(id: Uuid, expectedVersion: number): Promise<boolean> {
    const deleted = await this.tx
      .delete(themeInstances)
      .where(
        and(
          this.#own(id),
          eq(themeInstances.role, 'draft'),
          eq(themeInstances.version, expectedVersion),
        ),
      )
      .returning({ id: themeInstances.id });
    return deleted.length > 0;
  }

  async replaceSettings(
    id: Uuid,
    expectedVersion: number,
    settings: JsonObject,
    now: Date,
  ): Promise<InstanceRecord | null> {
    const [row] = await this.tx
      .update(themeInstances)
      .set({ settings, version: sql`${themeInstances.version} + 1`, updatedAt: now })
      .where(and(this.#own(id), eq(themeInstances.version, expectedVersion)))
      .returning();
    return row === undefined ? null : instanceOf(row);
  }

  async insertTemplate(
    instanceId: Uuid,
    { key, document }: { readonly key: string; readonly document: JsonObject },
    now: Date,
  ): Promise<boolean> {
    const inserted = await this.tx
      .insert(themeTemplates)
      .values({
        storeId: this.storeId,
        themeInstanceId: instanceId,
        key,
        document,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ key: themeTemplates.key });
    return inserted.length > 0;
  }

  async deleteTemplate(instanceId: Uuid, key: string, expectedVersion: number): Promise<boolean> {
    const deleted = await this.tx
      .delete(themeTemplates)
      .where(
        and(
          this.ofStore(themeTemplates.storeId),
          eq(themeTemplates.themeInstanceId, instanceId),
          eq(themeTemplates.key, key),
          eq(themeTemplates.version, expectedVersion),
        ),
      )
      .returning({ key: themeTemplates.key });
    return deleted.length > 0;
  }

  async templates(instanceId: Uuid): Promise<TemplateRecord[]> {
    const rows = await this.tx
      .select()
      .from(themeTemplates)
      .where(
        and(this.ofStore(themeTemplates.storeId), eq(themeTemplates.themeInstanceId, instanceId)),
      )
      .orderBy(asc(themeTemplates.key));
    return rows.map(templateOf);
  }

  async template(instanceId: Uuid, key: string): Promise<TemplateRecord | null> {
    const [row] = await this.tx
      .select()
      .from(themeTemplates)
      .where(
        and(
          this.ofStore(themeTemplates.storeId),
          eq(themeTemplates.themeInstanceId, instanceId),
          eq(themeTemplates.key, key),
        ),
      )
      .limit(1);
    return row === undefined ? null : templateOf(row);
  }

  async replaceTemplate(
    instanceId: Uuid,
    key: string,
    expectedVersion: number,
    document: JsonObject,
    now: Date,
  ): Promise<TemplateRecord | null> {
    const [row] = await this.tx
      .update(themeTemplates)
      .set({ document, version: sql`${themeTemplates.version} + 1`, updatedAt: now })
      .where(
        and(
          this.ofStore(themeTemplates.storeId),
          eq(themeTemplates.themeInstanceId, instanceId),
          eq(themeTemplates.key, key),
          eq(themeTemplates.version, expectedVersion),
        ),
      )
      .returning();
    return row === undefined ? null : templateOf(row);
  }

  async lockPublished(): Promise<InstanceRecord | null> {
    // Publishes of a store take a lock of their own first, so they run one after another. Locking
    // the published row alone is not enough: under READ COMMITTED a publisher that waited for that
    // row keeps its lock after the publish before it made the row a draft, and would ask for the
    // newly published one while holding a draft that another publisher waits for (a deadlock).
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`theme-publish:${this.storeId}`}, 0))`,
    );
    const [row] = await this.tx
      .select()
      .from(themeInstances)
      .where(and(this.ofStore(themeInstances.storeId), eq(themeInstances.role, 'published')))
      .for('update');
    return row === undefined ? null : instanceOf(row);
  }

  async lock(id: Uuid): Promise<InstanceRecord | null> {
    const [row] = await this.tx.select().from(themeInstances).where(this.#own(id)).for('update');
    return row === undefined ? null : instanceOf(row);
  }

  async lockForEdit(id: Uuid, edited: 'settings' | 'template'): Promise<InstanceRecord | null> {
    // Two edits that held the row for share would wait for each other to change it.
    const [row] = await this.tx
      .select()
      .from(themeInstances)
      .where(this.#own(id))
      .for(edited === 'settings' ? 'no key update' : 'share');
    return row === undefined ? null : instanceOf(row);
  }

  async overwrite(target: Uuid, state: ThemeState, now: Date): Promise<InstanceRecord> {
    const keys = state.templates.map(({ key }) => key);
    await this.tx
      .delete(themeTemplates)
      .where(
        and(
          this.ofStore(themeTemplates.storeId),
          eq(themeTemplates.themeInstanceId, target),
          ...(keys.length === 0 ? [] : [notInArray(themeTemplates.key, keys)]),
        ),
      );
    if (state.templates.length > 0) {
      await this.tx
        .insert(themeTemplates)
        .values(
          state.templates.map(({ key, document, version }) => ({
            storeId: this.storeId,
            themeInstanceId: target,
            key,
            document,
            version,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [themeTemplates.storeId, themeTemplates.themeInstanceId, themeTemplates.key],
          set: {
            document: sql`excluded.document`,
            // A template that did not change keeps its version, so its `ETag` stays valid.
            version: sql`greatest(excluded.version, ${themeTemplates.version}
              + (${themeTemplates.document} is distinct from excluded.document)::int)`,
            updatedAt: sql`case when ${themeTemplates.document} is distinct from excluded.document
              then excluded.updated_at else ${themeTemplates.updatedAt} end`,
          },
          setWhere: sql`${themeTemplates.document} is distinct from excluded.document
            or excluded.version > ${themeTemplates.version}`,
        });
    }
    const [row] = await this.tx
      .update(themeInstances)
      .set({
        settings: state.settings,
        version: sql`greatest(${themeInstances.version} + 1, ${state.version}::int)`,
        updatedAt: now,
      })
      .where(this.#own(target))
      .returning();
    if (row === undefined) throw new Error(`Theme instance ${target} vanished while locked`);
    return instanceOf(row);
  }

  async swapPublished(id: Uuid, previous: Uuid | null, now: Date): Promise<InstanceRecord> {
    // The previous one first: one published instance per store holds after every statement.
    if (previous !== null) {
      await this.tx
        .update(themeInstances)
        .set({ role: 'draft', version: sql`${themeInstances.version} + 1`, updatedAt: now })
        .where(this.#own(previous));
    }
    const [row] = await this.tx
      .update(themeInstances)
      .set({ role: 'published', version: sql`${themeInstances.version} + 1`, updatedAt: now })
      .where(this.#own(id))
      .returning();
    if (row === undefined) throw new Error(`Theme instance ${id} vanished while locked`);
    return instanceOf(row);
  }

  async deleteInstance(id: Uuid): Promise<void> {
    await this.tx.delete(themeInstances).where(this.#own(id));
  }

  async hasRevisions(): Promise<boolean> {
    const rows = await this.tx
      .select({ id: themeRevisions.id })
      .from(themeRevisions)
      .where(this.ofStore(themeRevisions.storeId))
      .limit(1);
    return rows.length > 0;
  }

  async addRevision(revision: {
    readonly id: Uuid;
    readonly instanceId: Uuid;
    readonly kind: RevisionRecord['kind'];
    readonly label: string | null;
    readonly snapshot: ThemeSnapshot;
    readonly createdBy: Uuid | null;
    readonly now: Date;
  }): Promise<void> {
    await this.tx.insert(themeRevisions).values({
      id: revision.id,
      storeId: this.storeId,
      themeInstanceId: revision.instanceId,
      kind: revision.kind,
      label: revision.label,
      snapshot: revision.snapshot,
      createdBy: revision.createdBy,
      createdAt: revision.now,
    });
  }

  async countVersions(instanceId: Uuid): Promise<number> {
    const [row] = await this.tx
      .select({ count: count() })
      .from(themeRevisions)
      .where(
        and(
          this.ofStore(themeRevisions.storeId),
          eq(themeRevisions.themeInstanceId, instanceId),
          eq(themeRevisions.kind, 'manual'),
        ),
      );
    return row?.count ?? 0;
  }

  async revisions(
    instanceId: Uuid,
    after: CreatedPosition | null,
    limit: number,
  ): Promise<RevisionRecord[]> {
    const rows = await this.tx
      .select({
        id: themeRevisions.id,
        kind: themeRevisions.kind,
        label: themeRevisions.label,
        createdBy: themeRevisions.createdBy,
        createdAt: themeRevisions.createdAt,
      })
      .from(themeRevisions)
      .where(
        and(
          this.ofStore(themeRevisions.storeId),
          eq(themeRevisions.themeInstanceId, instanceId),
          keysetAfter(HISTORY_ORDER, 'desc', after === null ? null : [after.createdAt, after.id]),
        ),
      )
      .orderBy(...keysetOrder(HISTORY_ORDER, 'desc'))
      .limit(limit);
    // Verified boundary: identifiers are the UUIDs the database holds.
    return rows as RevisionRecord[];
  }

  async snapshot(instanceId: Uuid, id?: Uuid): Promise<ThemeSnapshot | null> {
    const [row] = await this.tx
      .select({ snapshot: themeRevisions.snapshot })
      .from(themeRevisions)
      .where(
        and(
          this.ofStore(themeRevisions.storeId),
          eq(themeRevisions.themeInstanceId, instanceId),
          ...(id === undefined ? [] : [eq(themeRevisions.id, id)]),
        ),
      )
      .orderBy(...keysetOrder(HISTORY_ORDER, 'desc'))
      .limit(1);
    // Verified boundary: snapshots are the objects this module wrote.
    return row === undefined ? null : (row.snapshot as ThemeSnapshot);
  }
}

export function themeRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => ThemeRepository {
  return () => new PostgresThemeRepository(units.scope);
}
