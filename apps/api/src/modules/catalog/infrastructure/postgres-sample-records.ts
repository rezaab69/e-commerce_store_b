// Which products and collections are samples (`tenant.sample_records`), through a tenant repository
// of the current unit of work.
import type { Uuid } from '@sb/core';
import { sampleRecords } from '@sb/db';
import { asc } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { SampleRecord, SampleRecords } from '../application/sample-data.ts';

class PostgresSampleRecords extends TenantRepository implements SampleRecords {
  async list(): Promise<readonly SampleRecord[]> {
    const rows = await this.tx
      .select({ productId: sampleRecords.productId, collectionId: sampleRecords.collectionId })
      .from(sampleRecords)
      .where(this.ofStore(sampleRecords.storeId))
      .orderBy(asc(sampleRecords.id));
    // Verified boundary: each row names one of the two, by its UUID (a check constraint).
    return rows.map(({ productId, collectionId }) =>
      productId === null
        ? { kind: 'collection', id: collectionId as Uuid }
        : { kind: 'product', id: productId as Uuid },
    );
  }

  async add(records: readonly SampleRecord[]): Promise<void> {
    await this.tx.insert(sampleRecords).values(
      records.map(({ kind, id }) => ({
        storeId: this.storeId,
        ...(kind === 'product' ? { productId: id } : { collectionId: id }),
      })),
    );
  }

  async clear(): Promise<void> {
    await this.tx.delete(sampleRecords).where(this.ofStore(sampleRecords.storeId));
  }
}

export function sampleRecordsOf(units: UnitOfWork): () => SampleRecords {
  return () => new PostgresSampleRecords(units.scope);
}
