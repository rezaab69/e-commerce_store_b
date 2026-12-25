// `tenant.metafield_definitions` and `tenant.metafield_values` (data model §9), in the open unit of
// work of a store.
import type { Uuid } from '@sb/core';
import { metafieldDefinitions, metafieldValues } from '@sb/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { MetafieldRepository, StoredValue } from '../application/ports.ts';
import type {
  MetafieldDefinition,
  MetafieldOwner,
  MetafieldRules,
  MetafieldValue,
} from '../domain/metafields.ts';

function definitionOf(row: typeof metafieldDefinitions.$inferSelect): MetafieldDefinition {
  const { ownerType, key, type, name, description, isVisible, version } = row;
  return {
    // Verified boundary: identifiers are the UUIDs the database holds, and only `insert` and
    // `update` below write the rules.
    id: row.id as Uuid,
    ownerType,
    key,
    type,
    name,
    description,
    rules: row.rules as MetafieldRules,
    isVisible,
    version,
  };
}

const VALUE_COLUMNS = {
  definitionId: metafieldValues.definitionId,
  ownerId: metafieldValues.ownerId,
  value: metafieldValues.value,
} as const;

const valueOf = (row: {
  readonly definitionId: string;
  readonly ownerId: string;
  readonly value: unknown;
}): StoredValue => ({
  definitionId: row.definitionId as Uuid,
  ownerId: row.ownerId as Uuid,
  value: row.value as MetafieldValue,
});

class PostgresMetafields extends TenantRepository implements MetafieldRepository {
  async lock(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`metafields:${this.storeId}`}, 0))`,
    );
  }

  async definitions(ownerType?: MetafieldOwner): Promise<readonly MetafieldDefinition[]> {
    const rows = await this.tx
      .select()
      .from(metafieldDefinitions)
      .where(
        and(
          this.ofStore(metafieldDefinitions.storeId),
          ownerType === undefined ? undefined : eq(metafieldDefinitions.ownerType, ownerType),
        ),
      )
      .orderBy(asc(metafieldDefinitions.name), asc(metafieldDefinitions.id));
    return rows.map(definitionOf);
  }

  async find(id: Uuid): Promise<MetafieldDefinition | null> {
    const [row] = await this.tx.select().from(metafieldDefinitions).where(this.#is(id));
    return row === undefined ? null : definitionOf(row);
  }

  async insert(definition: MetafieldDefinition, now: Date): Promise<boolean> {
    const { storeId, ownerType, key } = metafieldDefinitions;
    const rows = await this.tx
      .insert(metafieldDefinitions)
      .values({ ...definition, storeId: this.storeId, createdAt: now, updatedAt: now })
      .onConflictDoNothing({ target: [storeId, ownerType, key] })
      .returning({ id: metafieldDefinitions.id });
    return rows.length > 0;
  }

  async update(
    { id, name, description, rules, isVisible, version }: MetafieldDefinition,
    expectedVersion: number,
    now: Date,
  ): Promise<boolean> {
    const rows = await this.tx
      .update(metafieldDefinitions)
      .set({ name, description, rules, isVisible, version, updatedAt: now })
      .where(and(this.#is(id), eq(metafieldDefinitions.version, expectedVersion)))
      .returning({ id: metafieldDefinitions.id });
    return rows.length > 0;
  }

  async delete(id: Uuid): Promise<void> {
    await this.tx.delete(metafieldDefinitions).where(this.#is(id));
  }

  async valuesOf(ownerIds: readonly Uuid[]): Promise<readonly StoredValue[]> {
    if (ownerIds.length === 0) return [];
    const rows = await this.tx
      .select(VALUE_COLUMNS)
      .from(metafieldValues)
      .where(this.#ofOwners(ownerIds));
    return rows.map(valueOf);
  }

  async visibleValuesOf(ownerIds: readonly Uuid[]): Promise<readonly StoredValue[]> {
    if (ownerIds.length === 0) return [];
    const rows = await this.tx
      .select(VALUE_COLUMNS)
      .from(metafieldValues)
      .innerJoin(
        metafieldDefinitions,
        and(
          eq(metafieldDefinitions.storeId, metafieldValues.storeId),
          eq(metafieldDefinitions.id, metafieldValues.definitionId),
        ),
      )
      .where(and(this.#ofOwners(ownerIds), eq(metafieldDefinitions.isVisible, true)));
    return rows.map(valueOf);
  }

  async save(
    { definitionId, ownerId, value }: StoredValue,
    ownerType: MetafieldOwner,
    now: Date,
  ): Promise<void> {
    await this.tx
      .insert(metafieldValues)
      .values({
        storeId: this.storeId,
        definitionId,
        ownerType,
        ownerId,
        value: this.#json(value),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [metafieldValues.storeId, metafieldValues.definitionId, metafieldValues.ownerId],
        set: { value: this.#json(value), updatedAt: now },
      });
  }

  async clear(definitionId: Uuid, ownerId: Uuid): Promise<void> {
    await this.tx
      .delete(metafieldValues)
      .where(
        and(
          this.ofStore(metafieldValues.storeId),
          eq(metafieldValues.definitionId, definitionId),
          eq(metafieldValues.ownerId, ownerId),
        ),
      );
  }

  async ownersShowing(imageId: string): Promise<readonly { type: MetafieldOwner; id: Uuid }[]> {
    const rows = await this.tx
      .selectDistinct({ type: metafieldValues.ownerType, id: metafieldValues.ownerId })
      .from(metafieldValues)
      .where(this.#showing(imageId));
    return rows.map(({ type, id }) => ({ type, id: id as Uuid }));
  }

  async clearImage(imageId: string): Promise<void> {
    await this.tx.delete(metafieldValues).where(this.#showing(imageId));
  }

  /** A number or a yes would become SQL's own; the column holds JSON. */
  #json(value: MetafieldValue) {
    return sql`${JSON.stringify(value)}::jsonb`;
  }

  #is(id: Uuid) {
    return and(this.ofStore(metafieldDefinitions.storeId), eq(metafieldDefinitions.id, id));
  }

  #ofOwners(ownerIds: readonly Uuid[]) {
    return and(
      this.ofStore(metafieldValues.storeId),
      inArray(metafieldValues.ownerId, [...ownerIds]),
    );
  }

  /** The value of a field of type image; a text that looks like one is only a text. */
  #showing(imageId: string) {
    const images = this.tx
      .select({ id: metafieldDefinitions.id })
      .from(metafieldDefinitions)
      .where(
        and(this.ofStore(metafieldDefinitions.storeId), eq(metafieldDefinitions.type, 'image')),
      );
    return and(
      this.ofStore(metafieldValues.storeId),
      eq(metafieldValues.value, this.#json(imageId)),
      inArray(metafieldValues.definitionId, images),
    );
  }
}

export function metafieldsOf(units: Pick<UnitOfWork, 'scope'>): () => MetafieldRepository {
  return () => new PostgresMetafields(units.scope);
}
