// The store's themes (`tenant.theme_instances`, `theme_templates`, `theme_revisions`; data model
// §8) through a tenant repository of the current unit of work, so the store filter and row-level
// security apply. Changes at an expected version are conditional updates (`… where version = $n`).
// Every publish locks the store's published row first; an edit locks its own row for share.
import type { Uuid } from '@sb/core';
import { themeInstances, themeRevisions, themeTemplates } from '@sb/db';
import { and, asc, eq, isNull, notInArray, sql } from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  CreatedPosition,
  InstanceRecord,
  JsonObject,
  LibraryInstance,
  NewInstance,
  PublishedState,
  TemplateRecord,
  ThemeRepository,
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

/** Publishes one after another rarely make a publisher ask for the lock more than twice. */
const LOCK_ATTEMPTS = 10;

const LIBRARY_ORDER = [themeInstances.createdAt, themeInstances.id];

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
        settings: of.settings,
        version: of.version,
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
    // Under READ COMMITTED a publisher that waited for this lock re-reads only the row it waited
    // for: when the publish before it made that row a draft, the statement returns nothing, though
    // another row is published now. A new statement has a new snapshot, so the lock is asked for
    // again until the row it returns is still the published one, or no row is published.
    for (let attempt = 1; ; attempt += 1) {
      const [row] = await this.tx
        .select()
        .from(themeInstances)
        .where(and(this.ofStore(themeInstances.storeId), eq(themeInstances.role, 'published')))
        .for('update');
      if (row !== undefined) return instanceOf(row);
      if ((await this.published()) === null) return null;
      if (attempt === LOCK_ATTEMPTS) {
        throw new Error('The published theme changed on every attempt to lock it');
      }
    }
  }

  async lock(id: Uuid): Promise<InstanceRecord | null> {
    const [row] = await this.tx.select().from(themeInstances).where(this.#own(id)).for('update');
    return row === undefined ? null : instanceOf(row);
  }

  async lockForEdit(id: Uuid): Promise<InstanceRecord | null> {
    const [row] = await this.tx.select().from(themeInstances).where(this.#own(id)).for('share');
    return row === undefined ? null : instanceOf(row);
  }

  async overwrite(target: Uuid, state: PublishedState, now: Date): Promise<InstanceRecord> {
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
          state.templates.map(({ key, document }) => ({
            storeId: this.storeId,
            themeInstanceId: target,
            key,
            document,
            version: 1,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [themeTemplates.storeId, themeTemplates.themeInstanceId, themeTemplates.key],
          set: {
            document: sql`excluded.document`,
            version: sql`${themeTemplates.version} + 1`,
            updatedAt: now,
          },
          // A template that did not change keeps its version, so its `ETag` stays valid.
          setWhere: sql`${themeTemplates.document} is distinct from excluded.document`,
        });
    }
    const [row] = await this.tx
      .update(themeInstances)
      .set({
        settings: state.settings,
        version: sql`${themeInstances.version} + 1`,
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

  async addRevision(revision: {
    readonly id: Uuid;
    readonly instanceId: Uuid;
    readonly kind: 'publish';
    readonly snapshot: JsonObject;
    readonly createdBy: Uuid | null;
    readonly now: Date;
  }): Promise<void> {
    await this.tx.insert(themeRevisions).values({
      id: revision.id,
      storeId: this.storeId,
      themeInstanceId: revision.instanceId,
      kind: revision.kind,
      snapshot: revision.snapshot,
      createdBy: revision.createdBy,
      createdAt: revision.now,
    });
  }
}

export function themeRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => ThemeRepository {
  return () => new PostgresThemeRepository(units.scope);
}
