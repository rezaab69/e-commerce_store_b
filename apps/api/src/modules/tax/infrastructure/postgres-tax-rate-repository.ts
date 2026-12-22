// `tenant.tax_rates` (data model §7), in the open unit of work of a store.
import type { Uuid } from '@sb/core';
import { taxRates } from '@sb/db';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { TaxRatePosition, TaxRateRepository } from '../application/ports.ts';
import { shortDecimal, type TaxPlace, type TaxRateRecord } from '../domain/tax-rates.ts';

const NAME_KEY = 'tax_rates_store_id_country_region_name_key';

/** Whether `error` (or what it wraps) is a violation of the key of names. */
function takesName(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ('code' in error && error.code === '23505' && 'constraint' in error) {
    return error.constraint === NAME_KEY;
  }
  return takesName(error.cause);
}

function recordOf(row: typeof taxRates.$inferSelect): TaxRateRecord {
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    countryCode: row.countryCode,
    regionCode: row.regionCode,
    name: row.name,
    rate: shortDecimal(row.rate),
  };
}

class PostgresTaxRateRepository extends TenantRepository implements TaxRateRepository {
  async lock(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`tax:${this.storeId}`}, 0))`,
    );
  }

  async count(): Promise<number> {
    const [row] = await this.tx
      .select({ count: count() })
      .from(taxRates)
      .where(this.ofStore(taxRates.storeId));
    return row?.count ?? 0;
  }

  async list({
    limit,
    after,
  }: {
    readonly limit: number;
    readonly after: TaxRatePosition | null;
  }): Promise<readonly TaxRateRecord[]> {
    const position = sql`(${taxRates.countryCode}, ${taxRates.regionCode}, ${taxRates.name}, ${taxRates.id})`;
    const rows = await this.tx
      .select()
      .from(taxRates)
      .where(
        and(
          this.ofStore(taxRates.storeId),
          after === null
            ? undefined
            : sql`${position} > (${after.countryCode}, ${after.regionCode}, ${after.name}, ${after.id}::uuid)`,
        ),
      )
      .orderBy(
        asc(taxRates.countryCode),
        asc(taxRates.regionCode),
        asc(taxRates.name),
        asc(taxRates.id),
      )
      .limit(limit);
    return rows.map(recordOf);
  }

  async find(id: Uuid): Promise<TaxRateRecord | null> {
    const [row] = await this.tx
      .select()
      .from(taxRates)
      .where(and(this.ofStore(taxRates.storeId), eq(taxRates.id, id)));
    return row === undefined ? null : recordOf(row);
  }

  async chargedAt({ countryCode, regionCode }: TaxPlace): Promise<readonly TaxRateRecord[]> {
    const rows = await this.tx
      .select()
      .from(taxRates)
      .where(
        and(
          this.ofStore(taxRates.storeId),
          eq(taxRates.countryCode, countryCode),
          inArray(taxRates.regionCode, ['', regionCode]),
        ),
      )
      .orderBy(asc(taxRates.regionCode), asc(taxRates.name));
    return rows.map(recordOf);
  }

  async insert(rate: TaxRateRecord, now: Date): Promise<boolean> {
    return this.#unlessTaken(() =>
      this.tx.transaction((tx) =>
        tx
          .insert(taxRates)
          .values({ ...rate, storeId: this.storeId, createdAt: now, updatedAt: now }),
      ),
    );
  }

  async update({ id, ...fields }: TaxRateRecord, now: Date): Promise<boolean> {
    return this.#unlessTaken(() =>
      this.tx.transaction((tx) =>
        tx
          .update(taxRates)
          .set({ ...fields, updatedAt: now })
          .where(and(this.ofStore(taxRates.storeId), eq(taxRates.id, id))),
      ),
    );
  }

  async #unlessTaken(write: () => Promise<unknown>): Promise<boolean> {
    try {
      await write();
      return true;
    } catch (error) {
      if (takesName(error)) return false;
      throw error;
    }
  }

  async delete(id: Uuid): Promise<boolean> {
    const rows = await this.tx
      .delete(taxRates)
      .where(and(this.ofStore(taxRates.storeId), eq(taxRates.id, id)))
      .returning({ id: taxRates.id });
    return rows.length > 0;
  }
}

/** The tax rates of the current unit's store; outside a unit it throws. */
export function taxRateRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => TaxRateRepository {
  return () => new PostgresTaxRateRepository(units.scope);
}
