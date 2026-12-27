// What became of the emails of stores (P7.8.4; infrastructure §8). No store in the labels: which one
// it was is in its log, and `system/trust-signals.ts` looks for the ones that stand out.
import { type Counter, metrics } from '@opentelemetry/api';

import type { EmailMeasures } from '../application/delivering.ts';

export class EmailMetrics implements EmailMeasures {
  readonly #emails: Counter;

  constructor() {
    this.#emails = metrics.getMeter('@sb/api').createCounter('sb.notifications.emails', {
      unit: '{email}',
      description:
        'Emails of stores by what became of them: sent, refused, failed, and of those sent, bounced and complained about.',
    });
    // From zero, so that the first of each is seen as an increase.
    for (const outcome of ['sent', 'refused', 'failed', 'bounced', 'complained'] as const) {
      this.#emails.add(0, { outcome });
    }
  }

  count(outcome: Parameters<EmailMeasures['count']>[0]): void {
    this.#emails.add(1, { outcome });
  }
}
