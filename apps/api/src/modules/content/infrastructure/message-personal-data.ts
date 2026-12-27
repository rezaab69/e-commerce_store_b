// What the contact form holds of a person (P7.6.1): the messages sent with their email.
import { formSubmissions } from '@sb/db';
import { and, asc, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DataSubject, PersonalDataHolder } from '../../customers/index.ts';

class Messages extends TenantRepository {
  #of({ email }: DataSubject) {
    return and(
      this.ofStore(formSubmissions.storeId),
      sql`lower(${formSubmissions.email}) = lower(${email})`,
    );
  }

  read(subject: DataSubject): Promise<readonly Record<string, unknown>[]> {
    return this.tx
      .select({
        email: formSubmissions.email,
        content: formSubmissions.payload,
        sentAt: formSubmissions.createdAt,
      })
      .from(formSubmissions)
      .where(this.#of(subject))
      .orderBy(asc(formSubmissions.createdAt), asc(formSubmissions.id));
  }

  async erase(subject: DataSubject): Promise<void> {
    await this.tx.delete(formSubmissions).where(this.#of(subject));
  }
}

export function messagePersonalData(units: UnitOfWork): PersonalDataHolder {
  return {
    read: (subject) => new Messages(units.scope).read(subject),
    erase: (subject) => new Messages(units.scope).erase(subject),
  };
}
