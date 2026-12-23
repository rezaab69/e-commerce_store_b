// The business metrics of the checkout (P4.12.4; NFR-OBS-03; infrastructure §8). No store in the
// labels: which one it was is in the logs and traces.
import { type Counter, type Histogram, metrics } from '@opentelemetry/api';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { CheckoutMeasures } from '../application/ports.ts';

/** In seconds, around the target of three (NFR-PERF-09). */
const COMPLETION_BUCKETS = Object.freeze([0.1, 0.25, 0.5, 1, 1.5, 2, 3, 5, 10, 30]);

export class CheckoutMetrics implements CheckoutMeasures {
  readonly #units: Pick<UnitOfWork, 'afterCommit'>;
  readonly #orders: Counter;
  readonly #oversold: Counter;
  readonly #duration: Histogram;
  readonly #returned: Counter;

  constructor(units: Pick<UnitOfWork, 'afterCommit'>) {
    this.#units = units;
    const meter = metrics.getMeter('@sb/api');
    this.#orders = meter.createCounter('sb.checkout.orders', {
      unit: '{order}',
      description: 'Orders placed, by the provider that was paid, and whether in test mode.',
    });
    this.#oversold = meter.createCounter('sb.checkout.oversold_orders', {
      unit: '{order}',
      description: 'Orders that were paid for beyond the stock.',
    });
    this.#duration = meter.createHistogram('sb.checkout.completion.duration', {
      unit: 's',
      description: 'From asking about a payment that was made to its order.',
      advice: { explicitBucketBoundaries: [...COMPLETION_BUCKETS] },
    });
    this.#returned = meter.createCounter('sb.checkout.payments_returned', {
      unit: '{payment}',
      description: 'Payments given back because no order could be made of them.',
    });
    // Rare, and each one counts: from zero, so that the first is seen as an increase.
    for (const test of [true, false]) this.#oversold.add(0, { test });
    this.#returned.add(0);
  }

  placed({ provider, oversold, test }: Parameters<CheckoutMeasures['placed']>[0]): Promise<void> {
    return this.#units.afterCommit(() => {
      this.#orders.add(1, { provider: provider ?? 'none', test });
      if (oversold) this.#oversold.add(1, { test });
      return Promise.resolve();
    });
  }

  completed(provider: string, ms: number): void {
    this.#duration.record(ms / 1_000, { provider });
  }

  returned(): void {
    this.#returned.add(1);
  }
}
