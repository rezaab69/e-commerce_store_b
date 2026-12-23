// Refunds on their way to the payment's provider (P4.9.3; commerce flows §8), in the worker: a
// refund that was recorded becomes a job of its own, since that asks the provider and an event is
// handled in one unit of work.
import { type EventEnvelope, refundRequested } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { UnrecoverableError } from 'bullmq';
import type { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { JobQueue } from '../../../runtime/queue/job.ts';
import { enqueueTenantJob, SteppedTenantJobProcessor } from '../../../runtime/queue/tenant-job.ts';
import type { JobContext } from '../../../runtime/queue/worker-host.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { MakeRefunds } from '../application/refunding.ts';
import { makeRefundJob } from '../infrastructure/refund-jobs.ts';

export class RefundRequestSubscriber implements EventSubscriber {
  readonly name = 'orders.make_refund';
  readonly events = [refundRequested];
  readonly #queue: JobQueue;
  readonly #units: Pick<UnitOfWork, 'context'>;

  constructor(queue: JobQueue, units: Pick<UnitOfWork, 'context'>) {
    this.#queue = queue;
    this.#units = units;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const data = refundRequested.data.parse(event.data);
    const orderId = decodeTypeId(ID_PREFIXES.order, data.orderId);
    const refundId = decodeTypeId(ID_PREFIXES.refund, data.refundId);
    // The envelope was checked against its contract: a wrong prefix is a defect of the producer.
    if (!orderId.ok || !refundId.ok) {
      throw new UnrecoverableError(`${data.refundId} is not a refund of an order`);
    }
    await enqueueTenantJob(
      this.#queue,
      { context: this.#units.context },
      makeRefundJob,
      { orderId: orderId.value, refundId: refundId.value },
      // The event delivered again is the same job.
      { jobId: `refund-${refundId.value}` },
    );
  }
}

const FIRST_WAIT_MS = 5_000;
const LONGEST_WAIT_MS = 15 * 60_000;

export class MakeRefundProcessor extends SteppedTenantJobProcessor<typeof makeRefundJob.data> {
  readonly job = makeRefundJob;
  readonly #refunds: MakeRefunds;

  constructor(refunds: MakeRefunds, units: UnitOfWork) {
    super(units);
    this.#refunds = refunds;
  }

  /**
   * A provider that does not answer is asked until it does: the refund stays pending, and the same
   * key moves the money once. A refusal is an answer.
   */
  protected async processSteps(
    { orderId, refundId }: z.output<typeof makeRefundJob.data>,
    { store }: { readonly store: StoreContext },
    { deferrals, retryLater }: JobContext,
  ): Promise<{ readonly refunded: string }> {
    // Verified boundary: the job's schema checked that the identifiers are UUIDs.
    const made = await this.#refunds.make(store, {
      orderId: orderId as Uuid,
      refundId: refundId as Uuid,
    });
    if (made.ok) return { refunded: refundId };
    const { code } = made.error;
    if (code === 'provider_unavailable' || code === 'conflict') {
      return retryLater(Math.min(FIRST_WAIT_MS * 2 ** Math.min(deferrals, 10), LONGEST_WAIT_MS));
    }
    throw new Error(`A refund could not be made: ${code}`);
  }
}
