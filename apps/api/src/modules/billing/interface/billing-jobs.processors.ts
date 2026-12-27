import type { JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { BillingRounds } from '../application/billing-rounds.ts';
import { billingCycleJob, billingPaymentsJob } from '../infrastructure/billing-jobs.ts';

export class BillingCycleProcessor implements JobProcessor<typeof billingCycleJob> {
  readonly job = billingCycleJob;
  readonly #rounds: Pick<BillingRounds, 'cycle'>;

  constructor(rounds: Pick<BillingRounds, 'cycle'>) {
    this.#rounds = rounds;
  }

  process(): Promise<{ readonly stores: number }> {
    return this.#rounds.cycle();
  }
}

export class BillingPaymentsProcessor implements JobProcessor<typeof billingPaymentsJob> {
  readonly job = billingPaymentsJob;
  readonly #rounds: Pick<BillingRounds, 'payments'>;

  constructor(rounds: Pick<BillingRounds, 'payments'>) {
    this.#rounds = rounds;
  }

  process(): Promise<{ readonly invoices: number }> {
    return this.#rounds.payments();
  }
}
