// The store's own audit log for visits of platform staff (PLT-002): the entry and the visit's session
// commit together, in the store's unit of work.
import type { Uuid } from '@sb/core';

import { StoreAuditLog } from '../../../runtime/audit/audit-log.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { MerchantLog } from '../application/ports.ts';

export class UnitOfWorkMerchantLog implements MerchantLog {
  readonly #units: UnitOfWork;

  constructor(units: UnitOfWork) {
    this.#units = units;
  }

  inStore<T>(storeId: Uuid, work: () => Promise<T>): Promise<T> {
    return this.#units.run({ storeId, actor: { kind: 'system', task: 'support-visit' } }, work);
  }

  record({ staffUserId, visitId, ...entry }: Parameters<MerchantLog['record']>[0]): Promise<void> {
    return new StoreAuditLog(this.#units.scope).record({
      ...entry,
      actor: { type: 'staff', id: staffUserId },
      resourceType: 'support_access',
      resourceId: visitId,
    });
  }
}
