// `tenant.consent_records`, in the open unit of work of a store.
import { consentRecords } from '@sb/db';
import { and, inArray, lt } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { ConsentChoice, ConsentRepository } from '../application/consent.ts';

class PostgresConsentRecords extends TenantRepository implements ConsentRepository {
  async append(choice: ConsentChoice, now: Date): Promise<void> {
    await this.tx
      .insert(consentRecords)
      .values({ ...choice, storeId: this.storeId, createdAt: now });
  }

  async removeBefore(before: Date, limit: number): Promise<number> {
    const old = this.tx
      .select({ id: consentRecords.id })
      .from(consentRecords)
      .where(and(this.ofStore(consentRecords.storeId), lt(consentRecords.createdAt, before)))
      .limit(limit);
    const removed = await this.tx
      .delete(consentRecords)
      .where(and(this.ofStore(consentRecords.storeId), inArray(consentRecords.id, old)))
      .returning({ id: consentRecords.id });
    return removed.length;
  }
}

export function consentRecordsOf(units: Pick<UnitOfWork, 'scope'>): () => ConsentRepository {
  return () => new PostgresConsentRecords(units.scope);
}
