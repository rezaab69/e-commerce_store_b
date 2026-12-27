// What discounts hold of a person (P7.6.1): which codes they used, and the codes made for them alone.
// A use stays counted, without whose it was.
import { discountCustomers, discountRedemptions, discounts } from '@sb/db';
import { and, asc, eq, or } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DataSubject, PersonalDataHolder } from '../../customers/index.ts';

class Discounts extends TenantRepository {
  #usesOf({ customerId, email }: DataSubject) {
    return and(
      this.ofStore(discountRedemptions.storeId),
      or(eq(discountRedemptions.customerId, customerId), eq(discountRedemptions.email, email)),
    );
  }

  read(subject: DataSubject): Promise<readonly Record<string, unknown>[]> {
    return this.tx
      .select({
        code: discounts.code,
        title: discounts.title,
        email: discountRedemptions.email,
        amount: discountRedemptions.amount,
      })
      .from(discountRedemptions)
      .innerJoin(
        discounts,
        and(
          eq(discounts.storeId, discountRedemptions.storeId),
          eq(discounts.id, discountRedemptions.discountId),
        ),
      )
      .where(this.#usesOf(subject))
      .orderBy(asc(discountRedemptions.id));
  }

  async erase(subject: DataSubject): Promise<void> {
    await this.tx
      .update(discountRedemptions)
      .set({ customerId: null, email: null })
      .where(this.#usesOf(subject));
    await this.tx
      .delete(discountCustomers)
      .where(
        and(
          this.ofStore(discountCustomers.storeId),
          eq(discountCustomers.customerId, subject.customerId),
        ),
      );
  }
}

export function discountPersonalData(units: UnitOfWork): PersonalDataHolder {
  return {
    read: (subject) => new Discounts(units.scope).read(subject),
    erase: (subject) => new Discounts(units.scope).erase(subject),
  };
}
