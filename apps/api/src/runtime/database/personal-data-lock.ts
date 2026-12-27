// Keeps the erasure of a person apart from the work that copies personal data (P7.6.1; security §10).
// A job that reads an address and writes it down again could read it before an erasure and write it
// after. Such work shares this lock of the store from before it reads until it commits; an erasure
// takes it alone, so it either sees and erases what was written, or the work finds nobody.
import { sql } from 'drizzle-orm';

import { TenantRepository } from './tenant-repository.ts';
import type { UnitOfWork } from './unit-of-work.ts';

class PersonalDataLock extends TenantRepository {
  readonly #key = sql`hashtextextended('personal_data:' || ${this.storeId}::text, 0)`;

  async share(): Promise<void> {
    await this.tx.execute(sql`select pg_advisory_xact_lock_shared(${this.#key})`);
  }

  async hold(): Promise<void> {
    await this.tx.execute(sql`select pg_advisory_xact_lock(${this.#key})`);
  }
}

/** Before reading personal data that the open unit of work will write somewhere else. */
export const copyingPersonalData = (units: Pick<UnitOfWork, 'scope'>) => (): Promise<void> =>
  new PersonalDataLock(units.scope).share();

/** Before erasing; until the open unit of work ends. */
export const erasingPersonalData = (units: Pick<UnitOfWork, 'scope'>) => (): Promise<void> =>
  new PersonalDataLock(units.scope).hold();
