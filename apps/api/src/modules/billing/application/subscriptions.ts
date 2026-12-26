// Subscriptions (BIL-002): every store starts trialing when it is created, in the transaction
// that creates it, so no store is ever without a plan. Choosing a plan and paying are `SubscriptionBilling`'s.
import { invariant, type Uuid } from '@sb/core';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import { TRIAL_PLAN_CODE, trialEndsAt } from '../domain/trial.ts';
import type { BillingRepository, PayingOrganization } from './ports.ts';

export class BillingSubscriptions {
  readonly #repository: BillingRepository;

  constructor(repository: BillingRepository) {
    this.#repository = repository;
  }

  /**
   * Starts the store's trial in the caller's transaction; nothing when it has a subscription.
   *
   * @throws {InvariantError} when the plan catalog has no trial plan.
   */
  async startTrial(
    transaction: ControlTransaction,
    store: {
      readonly storeId: Uuid;
      readonly organization: PayingOrganization;
      readonly now: Date;
    },
  ): Promise<void> {
    const plan = await this.#repository.latestPlanIn(transaction, TRIAL_PLAN_CODE);
    invariant(plan !== null, `The plan catalog has no ${TRIAL_PLAN_CODE} plan for trials`);
    await this.#repository.insertTrial(transaction, {
      storeId: store.storeId,
      organization: store.organization,
      planId: plan.id,
      trialEndsAt: trialEndsAt(store.now),
      now: store.now,
    });
  }
}
