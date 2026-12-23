// Whether every payment came to something (P4.12.3, P4.12.4; commerce flows §12; infrastructure §9).
// Every five minutes the worker looks across the stores for money that was held or taken without an
// order for it, and for refunds a provider has owed an answer for too long. What it finds is asked
// for again, by the same jobs that should have done it: `settle_checkout` makes the order or gives
// the money back, `make_refund` asks the provider, and both may run any number of times. The two
// numbers are gauges, and an alert rests on the first being zero.
//
// It runs as `sb_system`, which reads across stores; what is changed is changed by the jobs, each in
// its own store. A payment given back outside the platform is recorded with `markReturned`.
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { type BatchObservableResult, metrics } from '@opentelemetry/api';
import type { Clock, Uuid } from '@sb/core';
import type { SystemDatabase } from '@sb/db/system';
import type { Logger } from 'pino';
import { z } from 'zod';

import { settleCheckoutJob } from '../modules/checkout/index.ts';
import { makeRefundJob } from '../modules/orders/index.ts';
import { defineJob, type JobQueue } from '../runtime/queue/job.ts';
import { enqueueTenantJob } from '../runtime/queue/tenant-job.ts';
import type { JobContext, JobProcessor } from '../runtime/queue/worker-host.ts';
import { CLOCK, LOGGER } from '../runtime/tokens.ts';
import { type StuckRefund, StuckPayments, type UnclaimedPayment } from './stuck-payments.ts';
import { SYSTEM_DATABASE, SYSTEM_PAYMENTS_QUEUE } from './system.tokens.ts';

export const paymentIntegrityJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.payment_integrity',
  payload: z.object({}),
  schedule: '*/5 * * * *',
});

/** Found per run; the rest is found by the next ones. */
const LIMIT = 200;

@Injectable()
export class PaymentIntegrityProcessor implements JobProcessor<typeof paymentIntegrityJob> {
  readonly job = paymentIntegrityJob;
  readonly #stuck: StuckPayments;
  readonly #queue: JobQueue;
  readonly #clock: Clock;
  readonly #logger: Logger;

  constructor(
    @Inject(SYSTEM_DATABASE) db: SystemDatabase,
    @Inject(SYSTEM_PAYMENTS_QUEUE) queue: JobQueue,
    @Inject(CLOCK) clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#stuck = new StuckPayments(db, clock);
    this.#queue = queue;
    this.#clock = clock;
    this.#logger = logger;
  }

  async process(
    _payload: unknown,
    { jobId }: Pick<JobContext, 'jobId'>,
  ): Promise<{ readonly payments: number; readonly refunds: number }> {
    const [payments, refunds] = [
      await this.#stuck.payments(LIMIT),
      await this.#stuck.refunds(LIMIT),
    ];
    // Once an hour for each: the jobs themselves are tried again within it.
    const hour = this.#clock.now().toISOString().slice(0, 13);
    const contextOf = (storeId: Uuid) => ({
      context: { storeId, actor: { kind: 'job' as const, job: this.job.name, jobId } },
    });
    for (const { storeId, sessionId } of payments) {
      await enqueueTenantJob(
        this.#queue,
        contextOf(storeId),
        settleCheckoutJob,
        { sessionId },
        { jobId: `checkout-settle-${sessionId}-stuck-${hour}` },
      );
    }
    for (const { storeId, orderId, refundId } of refunds) {
      await enqueueTenantJob(
        this.#queue,
        contextOf(storeId),
        makeRefundJob,
        { orderId, refundId },
        { jobId: `refund-${refundId}-stuck-${hour}` },
      );
    }
    this.#report(payments, refunds);
    return { payments: payments.length, refunds: refunds.length };
  }

  #report(payments: readonly UnclaimedPayment[], refunds: readonly StuckRefund[]): void {
    for (const { storeId, sessionId, provider, mode, since } of payments) {
      this.#logger.error(
        { event: 'payments.without_order', storeId, sessionId, provider, mode, since },
        'A payment has no order: it is settled again',
      );
    }
    for (const { storeId, orderId, refundId, since } of refunds) {
      this.#logger.warn(
        { event: 'refunds.stuck', storeId, orderId, refundId, since },
        'A refund waits for its provider: it is asked for again',
      );
    }
  }
}

/** `sb.payments.without_order` and `sb.refunds.stuck`, counted whenever metrics are collected. */
@Injectable()
export class PaymentIntegrityGauges implements OnApplicationBootstrap, OnApplicationShutdown {
  readonly #stuck: StuckPayments;
  readonly #logger: Logger;
  #stop: () => void = () => undefined;

  constructor(
    @Inject(SYSTEM_DATABASE) db: SystemDatabase,
    @Inject(CLOCK) clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#stuck = new StuckPayments(db, clock);
    this.#logger = logger;
  }

  onApplicationBootstrap(): void {
    const meter = metrics.getMeter('@sb/api');
    const payments = meter.createObservableGauge('sb.payments.without_order', {
      unit: '{payment}',
      description: 'Payments held or taken for more than five minutes without an order, by mode.',
    });
    const refunds = meter.createObservableGauge('sb.refunds.stuck', {
      unit: '{refund}',
      description: 'Refunds asked for more than an hour ago that the provider has not answered.',
    });
    const observe = async (result: BatchObservableResult): Promise<void> => {
      try {
        const counts = await this.#stuck.counts();
        result.observe(payments, counts.live, { mode: 'live' });
        result.observe(payments, counts.test, { mode: 'test' });
        result.observe(refunds, counts.refunds);
      } catch (error) {
        // Nothing is observed: the alert on missing numbers finds it.
        this.#logger.warn(
          { event: 'payments.integrity_not_counted', err: error },
          'Payments without an order could not be counted',
        );
      }
    };
    meter.addBatchObservableCallback(observe, [payments, refunds]);
    this.#stop = () => {
      meter.removeBatchObservableCallback(observe, [payments, refunds]);
    };
  }

  onApplicationShutdown(): void {
    this.#stop();
  }
}
