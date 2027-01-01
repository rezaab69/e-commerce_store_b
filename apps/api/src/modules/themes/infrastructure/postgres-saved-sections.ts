// `tenant.saved_sections` (P5-WP11), in the store's unit of work.
import type { Uuid } from '@sb/core';
import { savedSections } from '@sb/db';
import { and, asc, count, eq, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { JsonObject } from '../application/ports.ts';
import type { SavedSectionRecord, SavedSectionRepository } from '../application/saved-sections.ts';

function recordOf(row: typeof savedSections.$inferSelect): SavedSectionRecord {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds, and only `insert` writes the
    // sections, whose shape the use case checked.
    id: row.id as Uuid,
    name: row.name,
    themeSlug: row.themeSlug,
    sections: row.sections as JsonObject[],
    createdBy: row.createdBy as Uuid | null,
    createdAt: row.createdAt,
  };
}

class PostgresSavedSections extends TenantRepository implements SavedSectionRepository {
  #own(id: Uuid) {
    return and(this.ofStore(savedSections.storeId), eq(savedSections.id, id));
  }

  async list(): Promise<readonly SavedSectionRecord[]> {
    const rows = await this.tx
      .select()
      .from(savedSections)
      .where(this.ofStore(savedSections.storeId))
      .orderBy(asc(sql`lower(${savedSections.name})`));
    return rows.map(recordOf);
  }

  async find(id: Uuid): Promise<SavedSectionRecord | null> {
    const [row] = await this.tx.select().from(savedSections).where(this.#own(id));
    return row === undefined ? null : recordOf(row);
  }

  async named(name: string): Promise<Uuid | null> {
    const [row] = await this.tx
      .select({ id: savedSections.id })
      .from(savedSections)
      .where(
        and(
          this.ofStore(savedSections.storeId),
          sql`lower(${savedSections.name}) = lower(${name})`,
        ),
      );
    return row === undefined ? null : (row.id as Uuid);
  }

  async count(): Promise<number> {
    const [row] = await this.tx
      .select({ count: count() })
      .from(savedSections)
      .where(this.ofStore(savedSections.storeId));
    return row?.count ?? 0;
  }

  async lock(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`saved-sections:${this.storeId}`}, 0))`,
    );
  }

  async insert(saved: SavedSectionRecord): Promise<void> {
    await this.tx.insert(savedSections).values({
      ...saved,
      sections: [...saved.sections],
      storeId: this.storeId,
    });
  }

  async rename(id: Uuid, name: string): Promise<void> {
    await this.tx.update(savedSections).set({ name }).where(this.#own(id));
  }

  async remove(id: Uuid): Promise<void> {
    await this.tx.delete(savedSections).where(this.#own(id));
  }
}

export function savedSectionsOf(units: Pick<UnitOfWork, 'scope'>): () => SavedSectionRepository {
  return () => new PostgresSavedSections(units.scope);
}
