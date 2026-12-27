// What analytics holds of a person (P7.6.1): the visits in which they placed their orders, which
// nothing but the order ties to them. Without that tie nobody can tell whose a visit was.
import { analyticsEvents } from '@sb/db';
import { and, asc, inArray, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DataSubject, PersonalDataHolder } from '../../customers/index.ts';

class Visits extends TenantRepository {
  #of({ orderIds }: DataSubject) {
    const visits = this.tx
      .select({ id: analyticsEvents.sessionId })
      .from(analyticsEvents)
      .where(
        and(this.ofStore(analyticsEvents.storeId), inArray(analyticsEvents.orderId, [...orderIds])),
      );
    return and(this.ofStore(analyticsEvents.storeId), inArray(analyticsEvents.sessionId, visits));
  }

  read(subject: DataSubject): Promise<readonly Record<string, unknown>[]> {
    return this.tx
      .select({
        type: analyticsEvents.type,
        path: analyticsEvents.path,
        source: analyticsEvents.source,
        campaign: analyticsEvents.campaign,
        device: analyticsEvents.device,
        at: analyticsEvents.occurredAt,
      })
      .from(analyticsEvents)
      .where(this.#of(subject))
      .orderBy(asc(analyticsEvents.occurredAt), asc(analyticsEvents.id));
  }

  /** Visits are append-only: the function can cut them off and nothing else. */
  async erase({ orderIds }: DataSubject): Promise<void> {
    await this.tx.execute(
      sql`select tenant.erase_visit_links(${sql.param([...orderIds])}::uuid[])`,
    );
  }
}

export function visitPersonalData(units: UnitOfWork): PersonalDataHolder {
  return {
    read: (subject) => new Visits(units.scope).read(subject),
    erase: (subject) => new Visits(units.scope).erase(subject),
  };
}
