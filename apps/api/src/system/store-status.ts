// Platform operators suspend, reinstate and close stores (P1.9.1; PLT-003 in full in P7). The
// change is the tenancy module's own `ChangeStoreStatus`: its lifecycle rules apply and it announces
// `store.status_changed`. It runs inside a control transaction opened here, which the use case
// joins, so the change, its event and the audit entry with the operator's reason commit together.
import { type AppError, type Clock, invariant, type Result, type Uuid } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';

import { PostgresBillingRepository } from '../modules/billing/infrastructure/postgres-billing-repository.ts';
import { BillingSubscriptions } from '../modules/billing/application/subscriptions.ts';
import { PlatformDomains } from '../modules/domains/application/platform-domains.ts';
import { PostgresDomainRepository } from '../modules/domains/infrastructure/postgres-domain-repository.ts';
import type { Store } from '../modules/tenancy/application/ports.ts';
import { ChangeStoreStatus } from '../modules/tenancy/application/store-status.ts';
import type { StoreStatus } from '../modules/tenancy/domain/lifecycle.ts';
import { PostgresTenancyStore } from '../modules/tenancy/infrastructure/postgres-tenancy-store.ts';
import { recordPlatformAudit } from '../runtime/audit/audit-log.ts';
import { asControlTransaction } from '../runtime/database/control-transaction.ts';

export interface StatusChange {
  readonly storeId: Uuid;
  readonly to: StoreStatus;
  /** Why, in the operator's words; kept in the audit log (PLT-003). */
  readonly reason: string;
  readonly operator: string;
}

export class StoreStatusChanger {
  readonly #db: RuntimeDatabase;
  readonly #storesDomain: string;
  readonly #clock: Clock;

  constructor(db: RuntimeDatabase, storesDomain: string, clock: Clock) {
    this.#db = db;
    this.#storesDomain = storesDomain;
    this.#clock = clock;
  }

  /** The store as changed, or `not_found`, or `conflict` for a transition the lifecycle refuses. */
  change(change: StatusChange): Promise<Result<Store & { readonly from: StoreStatus }, AppError>> {
    return this.#db.transaction(async (raw) => {
      const transaction = asControlTransaction(raw);
      const tenancy = new PostgresTenancyStore(
        this.#db,
        new PlatformDomains(new PostgresDomainRepository(), this.#storesDomain),
        new BillingSubscriptions(new PostgresBillingRepository(this.#db)),
        { controlTransaction: () => transaction },
      );
      const before = await tenancy.join(transaction, ({ stores }) => stores.find(change.storeId));
      const result = await new ChangeStoreStatus({ store: tenancy, clock: this.#clock }).execute(
        change.storeId,
        change.to,
      );
      if (!result.ok) return result;
      invariant(before !== null, 'A store the change found existed before it');
      await recordPlatformAudit(transaction, {
        action: 'store.status_changed',
        actor: { type: 'system', id: null },
        resourceType: 'store',
        resourceId: change.storeId,
        summary: {
          from: before.status,
          to: change.to,
          reason: change.reason,
          operator: change.operator,
        },
        occurredAt: result.value.statusChangedAt,
        organizationId: result.value.organizationId,
        storeId: change.storeId,
      });
      return { ok: true, value: { ...result.value, from: before.status } };
    });
  }
}
