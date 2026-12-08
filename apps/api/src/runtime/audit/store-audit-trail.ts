// The store's audit trail as the endpoint interceptor writes it: in the request's unit of work,
// so that the entry commits or rolls back with the change it records.
import { Inject, Injectable } from '@nestjs/common';

import { UnitOfWork } from '../database/unit-of-work.ts';
import { type AuditEntry, StoreAuditLog } from './audit-log.ts';

@Injectable()
export class StoreAuditTrail {
  readonly #units: UnitOfWork;

  constructor(@Inject(UnitOfWork) units: UnitOfWork) {
    this.#units = units;
  }

  /** Records `entry` in the current unit of work; there must be one. */
  record(entry: AuditEntry): Promise<void> {
    return new StoreAuditLog(this.#units.scope).record(entry);
  }
}
