// `tenant.shipping_zones` and `tenant.shipping_rates` (data model §7), in the open unit of work of a
// store. A zone's countries are kept as an array to search by, and the regions of those not shipped
// to as a whole beside it.
import type { Uuid } from '@sb/core';
import { shippingRates, shippingZones } from '@sb/db';
import { and, arrayContains, asc, eq, gt, inArray, ne, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  ListedZone,
  ShippingRepository,
  ZoneFields,
  ZonePosition,
} from '../application/ports.ts';
import { byPrice, type ShippingRate, type ShippingZone } from '../domain/shipping.ts';

type ZoneRow = typeof shippingZones.$inferSelect;
type RateRow = typeof shippingRates.$inferSelect;

function rateOf(row: RateRow): ShippingRate {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    zoneId: row.zoneId as Uuid,
    name: row.name,
    kind: row.kind,
    amount: row.amount,
    minValue: row.minValue,
    maxValue: row.maxValue,
    deliveryEstimate: row.deliveryEstimate,
    isActive: row.isActive,
  };
}

function zoneOf(row: ZoneRow, rates: readonly ShippingRate[]): ListedZone {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    name: row.name,
    countries: row.countries.map((countryCode) => ({
      countryCode,
      regionCodes: row.regions[countryCode] ?? [],
    })),
    rates: byPrice(rates),
    position: row.position,
  };
}

function columnsOf({ name, countries }: ZoneFields) {
  return {
    name,
    countries: countries.map(({ countryCode }) => countryCode),
    regions: Object.fromEntries(
      countries
        .filter(({ regionCodes }) => regionCodes.length > 0)
        .map(({ countryCode, regionCodes }) => [countryCode, [...regionCodes]]),
    ),
  };
}

class PostgresShippingRepository extends TenantRepository implements ShippingRepository {
  async lock(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`shipping:${this.storeId}`}, 0))`,
    );
  }

  async #withRates(rows: readonly ZoneRow[]): Promise<readonly ListedZone[]> {
    if (rows.length === 0) return [];
    const rates = await this.tx
      .select()
      .from(shippingRates)
      .where(
        and(
          this.ofStore(shippingRates.storeId),
          inArray(
            shippingRates.zoneId,
            rows.map(({ id }) => id),
          ),
        ),
      )
      .orderBy(asc(shippingRates.id));
    const byZone = Map.groupBy(rates.map(rateOf), ({ zoneId }) => zoneId);
    // Verified boundary: identifiers are the UUIDs the database holds.
    return rows.map((row) => zoneOf(row, byZone.get(row.id as Uuid) ?? []));
  }

  async zones(query: {
    readonly limit: number;
    readonly after: ZonePosition | null;
  }): Promise<readonly ListedZone[]> {
    const { after, limit } = query;
    const rows = await this.tx
      .select()
      .from(shippingZones)
      .where(
        and(
          this.ofStore(shippingZones.storeId),
          after === null
            ? undefined
            : or(
                gt(shippingZones.position, after.position),
                and(eq(shippingZones.position, after.position), gt(shippingZones.id, after.id)),
              ),
        ),
      )
      .orderBy(asc(shippingZones.position), asc(shippingZones.id))
      .limit(limit);
    return this.#withRates(rows);
  }

  async zone(id: Uuid): Promise<ShippingZone | null> {
    const rows = await this.tx
      .select()
      .from(shippingZones)
      .where(and(this.ofStore(shippingZones.storeId), eq(shippingZones.id, id)));
    return (await this.#withRates(rows))[0] ?? null;
  }

  async zoneOfCountry(countryCode: string): Promise<ShippingZone | null> {
    const rows = await this.tx
      .select()
      .from(shippingZones)
      .where(
        and(
          this.ofStore(shippingZones.storeId),
          arrayContains(shippingZones.countries, [countryCode]),
        ),
      )
      .limit(1);
    return (await this.#withRates(rows))[0] ?? null;
  }

  async othersThan(except: Uuid | null) {
    const rows = await this.tx
      .select({ countries: shippingZones.countries })
      .from(shippingZones)
      .where(
        and(
          this.ofStore(shippingZones.storeId),
          except === null ? undefined : ne(shippingZones.id, except),
        ),
      );
    return { zones: rows.length, countries: new Set(rows.flatMap(({ countries }) => countries)) };
  }

  async insertZone(id: Uuid, zone: ZoneFields, now: Date): Promise<void> {
    const last = this.tx
      .select({ next: sql`coalesce(max(${shippingZones.position}) + 1, 0)` })
      .from(shippingZones)
      .where(this.ofStore(shippingZones.storeId));
    await this.tx.insert(shippingZones).values({
      id,
      storeId: this.storeId,
      ...columnsOf(zone),
      position: sql`(${last})`,
      createdAt: now,
      updatedAt: now,
    });
  }

  async updateZone(id: Uuid, zone: ZoneFields, now: Date): Promise<void> {
    await this.tx
      .update(shippingZones)
      .set({ ...columnsOf(zone), updatedAt: now })
      .where(and(this.ofStore(shippingZones.storeId), eq(shippingZones.id, id)));
  }

  async deleteZone(id: Uuid): Promise<boolean> {
    const rows = await this.tx
      .delete(shippingZones)
      .where(and(this.ofStore(shippingZones.storeId), eq(shippingZones.id, id)))
      .returning({ id: shippingZones.id });
    return rows.length > 0;
  }

  async rate(id: Uuid): Promise<ShippingRate | null> {
    const [row] = await this.tx
      .select()
      .from(shippingRates)
      .where(and(this.ofStore(shippingRates.storeId), eq(shippingRates.id, id)));
    return row === undefined ? null : rateOf(row);
  }

  async insertRate(rate: ShippingRate, now: Date): Promise<void> {
    await this.tx
      .insert(shippingRates)
      .values({ ...rate, storeId: this.storeId, createdAt: now, updatedAt: now });
  }

  async updateRate({ id, zoneId, ...fields }: ShippingRate, now: Date): Promise<void> {
    await this.tx
      .update(shippingRates)
      .set({ ...fields, updatedAt: now })
      .where(
        and(
          this.ofStore(shippingRates.storeId),
          eq(shippingRates.zoneId, zoneId),
          eq(shippingRates.id, id),
        ),
      );
  }

  async deleteRate(id: Uuid): Promise<boolean> {
    const rows = await this.tx
      .delete(shippingRates)
      .where(and(this.ofStore(shippingRates.storeId), eq(shippingRates.id, id)))
      .returning({ id: shippingRates.id });
    return rows.length > 0;
  }
}

/** The shipping repository of the current unit's store; outside a unit it throws. */
export function shippingRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => ShippingRepository {
  return () => new PostgresShippingRepository(units.scope);
}
