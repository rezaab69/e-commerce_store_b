// The payments of an order, for the orders module, in its open unit of work: what the ledger holds,
// and the money staff received outside the platform (commerce flows §4.2).
import type { Money, Uuid } from '@sb/core';

import type { OrderTransactionRecord, SessionDependencies } from './ports.ts';

export class OrderPayments {
  readonly #deps: Pick<SessionDependencies, 'clock' | 'ids' | 'ledger'>;

  constructor(deps: Pick<SessionDependencies, 'clock' | 'ids' | 'ledger'>) {
    this.#deps = deps;
  }

  /** The oldest first. */
  ofOrder(orderId: Uuid): Promise<readonly OrderTransactionRecord[]> {
    return this.#deps.ledger().ofOrder(orderId);
  }

  /** The whole of a manual method's payment: the ledger takes it once for an order. */
  async received(orderId: Uuid, provider: string, amount: Money): Promise<void> {
    await this.#deps.ledger().recordReceived({
      id: this.#deps.ids.next(),
      orderId,
      provider,
      amount,
      processedAt: this.#deps.clock.now(),
    });
  }
}
