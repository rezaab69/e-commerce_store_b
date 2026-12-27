// What custom fields hold of a person (P7.6.1): those of the customer and of their orders.
import { metafieldDefinitions, metafieldValues } from '@sb/db';
import { and, asc, eq, inArray, or } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DataSubject, PersonalDataHolder } from '../../customers/index.ts';

class Fields extends TenantRepository {
  #of({ customerId, orderIds }: DataSubject) {
    return and(
      this.ofStore(metafieldValues.storeId),
      or(
        and(eq(metafieldValues.ownerType, 'customer'), eq(metafieldValues.ownerId, customerId)),
        and(
          eq(metafieldValues.ownerType, 'order'),
          inArray(metafieldValues.ownerId, [...orderIds]),
        ),
      ),
    );
  }

  read(subject: DataSubject): Promise<readonly Record<string, unknown>[]> {
    return this.tx
      .select({
        of: metafieldValues.ownerType,
        name: metafieldDefinitions.name,
        value: metafieldValues.value,
      })
      .from(metafieldValues)
      .innerJoin(
        metafieldDefinitions,
        and(
          eq(metafieldDefinitions.storeId, metafieldValues.storeId),
          eq(metafieldDefinitions.id, metafieldValues.definitionId),
        ),
      )
      .where(this.#of(subject))
      .orderBy(asc(metafieldValues.id));
  }

  async erase(subject: DataSubject): Promise<void> {
    await this.tx.delete(metafieldValues).where(this.#of(subject));
  }
}

export function fieldPersonalData(units: UnitOfWork): PersonalDataHolder {
  return {
    read: (subject) => new Fields(units.scope).read(subject),
    erase: (subject) => new Fields(units.scope).erase(subject),
  };
}
