// What draft orders hold of a person (P7.6.1): whom each is for and what it says to them. A draft that
// became an order stays without either; the others go with their carts.
import { draftOrders } from '@sb/db';
import { and, asc, inArray, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DataSubject, PersonalDataHolder } from '../../customers/index.ts';

class Drafts extends TenantRepository {
  #of({ email, orderIds }: DataSubject) {
    return and(
      this.ofStore(draftOrders.storeId),
      or(
        sql`lower(${draftOrders.email}) = lower(${email})`,
        inArray(draftOrders.orderId, [...orderIds]),
      ),
    );
  }

  read(subject: DataSubject): Promise<readonly Record<string, unknown>[]> {
    return this.tx
      .select({
        number: draftOrders.number,
        email: draftOrders.email,
        customerName: draftOrders.customerName,
        message: draftOrders.message,
        sentAt: draftOrders.sentAt,
        createdAt: draftOrders.createdAt,
      })
      .from(draftOrders)
      .where(this.#of(subject))
      .orderBy(asc(draftOrders.createdAt), asc(draftOrders.id));
  }

  async erase(subject: DataSubject): Promise<void> {
    await this.tx
      .update(draftOrders)
      .set({ email: '', customerName: '', message: '' })
      .where(this.#of(subject));
  }
}

export function draftPersonalData(units: UnitOfWork): PersonalDataHolder {
  return {
    read: (subject) => new Drafts(units.scope).read(subject),
    erase: (subject) => new Drafts(units.scope).erase(subject),
  };
}
