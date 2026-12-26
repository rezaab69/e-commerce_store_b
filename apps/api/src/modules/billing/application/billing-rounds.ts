// The worker's rounds over what is due (P7.2.5). A store that fails is reported and does not keep
// the others waiting; the next round takes it again.
import type { Clock, Uuid } from '@sb/core';

import type { DueBilling } from './billing-ports.ts';
import type { SubscriptionBilling } from './subscription-billing.ts';

const BATCH = 100;
/** By then the browser had its time to come back and ask itself. */
const ASK_AFTER_MS = 2 * 60 * 1_000;

export interface BillingRoundDependencies {
  readonly clock: Clock;
  readonly due: DueBilling;
  readonly billing: Pick<SubscriptionBilling, 'confirm' | 'tick'>;
  readonly onFailure: (error: unknown, storeId: Uuid) => void;
}

export class BillingRounds {
  readonly #deps: BillingRoundDependencies;

  constructor(deps: BillingRoundDependencies) {
    this.#deps = deps;
  }

  async cycle(): Promise<{ readonly stores: number }> {
    const { billing, clock, due } = this.#deps;
    const stores = await due.subscriptions(clock.now(), BATCH);
    for (const storeId of stores) await this.#each(storeId, () => billing.tick(storeId));
    return { stores: stores.length };
  }

  async payments(): Promise<{ readonly invoices: number }> {
    const { billing, clock, due } = this.#deps;
    const before = new Date(clock.now().getTime() - ASK_AFTER_MS);
    const waiting = await due.payments(before, BATCH);
    for (const { invoiceId, storeId } of waiting) {
      await this.#each(storeId, () => billing.confirm(storeId, invoiceId));
    }
    return { invoices: waiting.length };
  }

  async #each(storeId: Uuid, work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.#deps.onFailure(error, storeId);
    }
  }
}
