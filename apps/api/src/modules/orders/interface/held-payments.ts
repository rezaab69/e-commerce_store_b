// Held payments in the worker (P6.7.5; PAY-009; commerce flows §5.4): what staff asked of one
// becomes a job of its own, since that asks the provider and an event is handled in one unit of
// work; and each hour every one of a store is looked at, whose provider may have given it back.
import { type EventEnvelope, paymentActionRequested } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { UnrecoverableError } from 'bullmq';
import type { z } from 'zod';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { JobQueue } from '../../../runtime/queue/job.ts';
import { enqueueTenantJob, SteppedTenantJobProcessor } from '../../../runtime/queue/tenant-job.ts';
import type { JobContext } from '../../../runtime/queue/worker-host.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { HeldPayments } from '../application/holding.ts';
import { actOnPaymentJob, reviewHeldPaymentsJob } from '../infrastructure/held-payment-jobs.ts';

export class PaymentActionSubscriber implements EventSubscriber {
  readonly name = 'orders.act_on_payment';
  readonly events = [paymentActionRequested];
  readonly #queue: JobQueue;
  readonly #units: Pick<UnitOfWork, 'context'>;

  constructor(queue: JobQueue, units: Pick<UnitOfWork, 'context'>) {
    this.#queue = queue;
    this.#units = units;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const data = paymentActionRequested.data.parse(event.data);
    const orderId = decodeTypeId(ID_PREFIXES.order, data.orderId);
    // The envelope was checked against its contract: a wrong prefix is a defect of the producer.
    if (!orderId.ok) throw new UnrecoverableError(`${data.orderId} is not an order`);
    await enqueueTenantJob(
      this.#queue,
      { context: this.#units.context },
      actOnPaymentJob,
      { orderId: orderId.value },
      // The event delivered again is the same job.
      { jobId: `held-${event.id}` },
    );
  }
}

const FIRST_WAIT_MS = 5_000;
const LONGEST_WAIT_MS = 15 * 60_000;

export class ActOnPaymentProcessor extends SteppedTenantJobProcessor<typeof actOnPaymentJob.data> {
  readonly job = actOnPaymentJob;
  readonly #held: Pick<HeldPayments, 'act'>;

  constructor(held: Pick<HeldPayments, 'act'>, units: UnitOfWork) {
    super(units);
    this.#held = held;
  }

  /** A provider that does not answer is asked until it does: a payment is taken once. */
  protected async processSteps(
    { orderId }: z.output<typeof actOnPaymentJob.data>,
    { store }: { readonly store: StoreContext },
    { deferrals, retryLater }: JobContext,
  ): Promise<{ readonly order: string }> {
    // Verified boundary: the job's schema checked that the identifier is a UUID.
    const done = await this.#held.act(store, orderId as Uuid);
    if (done.ok) return { order: orderId };
    const { code } = done.error;
    if (code === 'provider_unavailable' || code === 'conflict') {
      return retryLater(Math.min(FIRST_WAIT_MS * 2 ** Math.min(deferrals, 10), LONGEST_WAIT_MS));
    }
    throw new Error(`A held payment could not be acted on: ${code}`);
  }
}

export class ReviewHeldPaymentsProcessor extends SteppedTenantJobProcessor<
  typeof reviewHeldPaymentsJob.data
> {
  readonly job = reviewHeldPaymentsJob;
  readonly #held: Pick<HeldPayments, 'review'>;

  constructor(held: Pick<HeldPayments, 'review'>, units: UnitOfWork) {
    super(units);
    this.#held = held;
  }

  protected async processSteps(
    _data: z.output<typeof reviewHeldPaymentsJob.data>,
    { store }: { readonly store: StoreContext },
  ): Promise<{ readonly reminded: number }> {
    const { reminded, failures } = await this.#held.review(store);
    // The others were looked at: the next hour asks again about these.
    if (failures.length > 0) throw new Error(`Held payments not checked: ${failures.join(', ')}`);
    return { reminded };
  }
}
