import type { ControlTransaction } from '../src/runtime/database/control-transaction.ts';

/**
 * A transaction for unit tests whose fakes receive one but never use it. It has no prototype and
 * no methods, so a query through it fails at once with a `TypeError`.
 */
export function inertTransaction(): ControlTransaction {
  return Object.freeze(Object.create(null)) as ControlTransaction;
}
