// What the email log holds of a person (P7.6.1): the emails sent to them.
import { emailMessages } from '@sb/db';
import { and, asc, eq } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DataSubject, PersonalDataHolder } from '../../customers/index.ts';

class Emails extends TenantRepository {
  #of({ email }: DataSubject) {
    return and(this.ofStore(emailMessages.storeId), eq(emailMessages.toEmail, email));
  }

  read(subject: DataSubject): Promise<readonly Record<string, unknown>[]> {
    return this.tx
      .select({
        type: emailMessages.type,
        to: emailMessages.toEmail,
        subject: emailMessages.subject,
        status: emailMessages.status,
        sentAt: emailMessages.sentAt,
      })
      .from(emailMessages)
      .where(this.#of(subject))
      .orderBy(asc(emailMessages.createdAt), asc(emailMessages.id));
  }

  async erase(subject: DataSubject): Promise<void> {
    await this.tx.delete(emailMessages).where(this.#of(subject));
  }
}

export function emailPersonalData(units: UnitOfWork): PersonalDataHolder {
  return {
    read: (subject) => new Emails(units.scope).read(subject),
    erase: (subject) => new Emails(units.scope).erase(subject),
  };
}
