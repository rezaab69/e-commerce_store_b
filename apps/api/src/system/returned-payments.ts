// A payment without an order whose money went back outside the platform (P4.12.3; runbook:
// docs/operations/payment-anomalies.md): the provider refused to give it back, and the
// merchant returned it. The operator records that, so that the ledger is whole and the alert ends.
// It opens the store's transaction itself, like collection-rebuild.ts, for the CLI cannot load the
// decorated `UnitOfWork`.
import {
  type AppError,
  appError,
  type Clock,
  createUuidV7Generator,
  err,
  ID_PREFIXES,
  encodeTypeId,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';
import { type RuntimeDatabase, stores, withStore } from '@sb/db';
import { eq } from 'drizzle-orm';

import { isReturned } from '../modules/payments/domain/session.ts';
import { paymentRepositories } from '../modules/payments/infrastructure/postgres-payment-repositories.ts';
import { recordPlatformAudit } from '../runtime/audit/audit-log.ts';
import { asControlTransaction } from '../runtime/database/control-transaction.ts';
import { createTenantScope } from '../runtime/database/tenant-repository.ts';

export interface ReturnedPayment {
  readonly storeId: Uuid;
  readonly sessionId: Uuid;
  /** How the money went back, in the operator's words; kept in the audit log. */
  readonly reason: string;
  readonly operator: string;
}

export class ReturnedPayments {
  readonly #db: RuntimeDatabase;
  readonly #clock: Clock;

  constructor(db: RuntimeDatabase, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  /** Records it once; refused for a payment that has an order, or whose money is not here. */
  markReturned({
    storeId,
    sessionId,
    reason,
    operator,
  }: ReturnedPayment): Promise<Result<null, AppError>> {
    return withStore(this.#db, storeId, async (tenant) => {
      const { ledger, sessions } = paymentRepositories({
        scope: createTenantScope(
          { storeId, actor: { kind: 'system', task: 'payment-returned' } },
          tenant,
        ),
      });
      const session = await sessions().lock(sessionId);
      if (session === null) return err(notFoundError('Payment'));
      if ((await ledger().orderOf(sessionId)) !== null) {
        return err(appError('conflict', 'This payment has an order: refund the order instead.'));
      }
      if (isReturned(await ledger().ofSession(sessionId))) {
        return err(appError('conflict', 'This payment was given back already.'));
      }
      const { providerRef, status } = session;
      if (providerRef === null || (status !== 'authorized' && status !== 'captured')) {
        return err(appError('conflict', 'No money was held or taken for this payment.'));
      }
      const now = this.#clock.now();
      await ledger().record({
        id: createUuidV7Generator({ clock: this.#clock }).next(),
        kind: status === 'captured' ? 'refund' : 'void',
        status: 'success',
        sessionId,
        amount: session.amount,
        provider: session.provider,
        providerRef,
        errorCode: null,
        processedAt: now,
      });
      const transaction = asControlTransaction(tenant);
      const [store] = await transaction
        .select({ organizationId: stores.organizationId })
        .from(stores)
        .where(eq(stores.id, storeId));
      invariant(store !== undefined, 'A payment belongs to a store');
      await recordPlatformAudit(transaction, {
        action: 'payment.marked_returned',
        actor: { type: 'system', id: null },
        resourceType: 'payment_session',
        resourceId: sessionId,
        summary: {
          payment: encodeTypeId(ID_PREFIXES.paymentSession, sessionId),
          reason,
          operator,
        },
        occurredAt: now,
        organizationId: store.organizationId as Uuid,
        storeId,
      });
      return ok(null);
    });
  }
}
