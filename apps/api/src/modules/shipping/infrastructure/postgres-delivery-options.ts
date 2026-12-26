// `tenant.delivery_options` (data model §7), in the open unit of work of a store.
import { omit, type Uuid } from '@sb/core';
import { deliveryOptions } from '@sb/db';
import { and, asc, eq, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DeliveryOptionRepository } from '../application/delivery-options.ts';
import type { DeliveryOption } from '../domain/delivery.ts';

function optionOf(row: typeof deliveryOptions.$inferSelect): DeliveryOption {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    kind: row.kind,
    name: row.name,
    amount: row.amount,
    instructions: row.instructions,
    countryCode: row.countryCode,
    regionCode: row.regionCode,
    cities: row.cities,
    postalPrefixes: row.postalPrefixes,
    minOrderAmount: row.minOrderAmount,
    isActive: row.isActive,
  };
}

function columnsOf(option: DeliveryOption) {
  const { cities, postalPrefixes } = option;
  return {
    ...omit(option, ['id']),
    cities: [...cities],
    postalPrefixes: [...postalPrefixes],
  };
}

class PostgresDeliveryOptions extends TenantRepository implements DeliveryOptionRepository {
  async lock(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`delivery_options:${this.storeId}`}, 0))`,
    );
  }

  async all(): Promise<readonly DeliveryOption[]> {
    const rows = await this.tx
      .select()
      .from(deliveryOptions)
      .where(this.ofStore(deliveryOptions.storeId))
      .orderBy(asc(deliveryOptions.position), asc(deliveryOptions.id));
    return rows.map(optionOf);
  }

  async find(id: Uuid): Promise<DeliveryOption | null> {
    const [row] = await this.tx
      .select()
      .from(deliveryOptions)
      .where(and(this.ofStore(deliveryOptions.storeId), eq(deliveryOptions.id, id)));
    return row === undefined ? null : optionOf(row);
  }

  async insert(option: DeliveryOption, now: Date): Promise<void> {
    const [last] = await this.tx
      .select({ next: sql<number>`coalesce(max(${deliveryOptions.position}), 0)::int + 1` })
      .from(deliveryOptions)
      .where(this.ofStore(deliveryOptions.storeId));
    await this.tx.insert(deliveryOptions).values({
      ...columnsOf(option),
      id: option.id,
      storeId: this.storeId,
      position: last?.next ?? 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  async update(option: DeliveryOption, now: Date): Promise<void> {
    await this.tx
      .update(deliveryOptions)
      .set({ ...columnsOf(option), updatedAt: now })
      .where(and(this.ofStore(deliveryOptions.storeId), eq(deliveryOptions.id, option.id)));
  }

  async delete(id: Uuid): Promise<boolean> {
    const rows = await this.tx
      .delete(deliveryOptions)
      .where(and(this.ofStore(deliveryOptions.storeId), eq(deliveryOptions.id, id)))
      .returning({ id: deliveryOptions.id });
    return rows.length > 0;
  }
}

export function deliveryOptionsOf(
  units: Pick<UnitOfWork, 'scope'>,
): () => DeliveryOptionRepository {
  return () => new PostgresDeliveryOptions(units.scope);
}
