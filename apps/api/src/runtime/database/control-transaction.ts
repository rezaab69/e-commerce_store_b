// A transaction of the runtime role on control-plane (`platform`) tables, opened by one module and
// handed to another so that both write in it (system architecture §6.3, rule 2). Unlike a
// `TenantTransaction`, it has no store setting.
import type { Brand } from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';

type RuntimeTransaction = Parameters<Parameters<RuntimeDatabase['transaction']>[0]>[0];

export type ControlTransaction = Brand<RuntimeTransaction, 'ControlTransaction'>;

/** Marks a transaction of the runtime role as a control-plane one. */
export function asControlTransaction(transaction: RuntimeTransaction): ControlTransaction {
  // Verified boundary: the brand only records how the transaction is used.
  return transaction as ControlTransaction;
}
