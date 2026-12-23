// The business metrics of payments (P4.12.4; infrastructure §8): what became of them, and how their
// providers answer. No store in the labels: which one it was is in the logs and traces.
import { type Counter, metrics } from '@opentelemetry/api';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { PaymentMeasures, PaymentSession } from '../application/ports.ts';
import type { ProviderOutcome } from '../application/provider.ts';

export class PaymentMetrics implements PaymentMeasures {
  readonly #units: Pick<UnitOfWork, 'afterCommit'>;
  readonly #sessions: Counter;
  readonly #calls: Counter;

  constructor(units: Pick<UnitOfWork, 'afterCommit'>) {
    this.#units = units;
    const meter = metrics.getMeter('@sb/api');
    this.#sessions = meter.createCounter('sb.payments.sessions', {
      unit: '{payment}',
      description: 'Payments that came to a state, by provider, mode and state.',
    });
    this.#calls = meter.createCounter('sb.payments.provider.calls', {
      unit: '{call}',
      description: 'Calls to payment providers, by provider, mode and outcome.',
    });
  }

  moved({ provider, mode, status }: PaymentSession): Promise<void> {
    return this.#units.afterCommit(() => {
      this.#sessions.add(1, { provider, mode, status });
      return Promise.resolve();
    });
  }

  asked(
    { provider, mode }: Pick<PaymentSession, 'provider' | 'mode'>,
    outcome: ProviderOutcome,
  ): void {
    this.#calls.add(1, { provider, mode, outcome });
  }
}
