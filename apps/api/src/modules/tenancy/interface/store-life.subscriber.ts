// The life of a store in the worker (P7-WP3): its status follows its subscription, and its people are
// told by email what happens to it.
import {
  type EventEnvelope,
  storeStatusChanged,
  subscriptionChanged,
  subscriptionReminderDue,
  webhookDisabled,
} from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';
import type { z } from 'zod';

import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import { enqueueJob, type JobQueue } from '../../../runtime/queue/job.ts';
import type { JobProcessor } from '../../../runtime/queue/worker-host.ts';
import type { FollowSubscription } from '../application/closing.ts';
import type { SendStoreNotice } from '../application/notices.ts';
import { storeNoticeJob } from '../infrastructure/store-notice-emails.ts';

function storeOf({ storeId }: Pick<EventEnvelope, 'storeId'>): Uuid {
  const decoded = storeId === null ? null : decodeTypeId(ID_PREFIXES.store, storeId);
  invariant(decoded?.ok === true, 'An event of a store names it');
  return decoded.value;
}

export class SubscriptionStatusSubscriber implements EventSubscriber {
  readonly name = 'tenancy.follow_subscription';
  readonly events = [subscriptionChanged];
  readonly #follow: Pick<FollowSubscription, 'execute'>;

  constructor(follow: Pick<FollowSubscription, 'execute'>) {
    this.#follow = follow;
  }

  handle(event: EventEnvelope): Promise<void> {
    return this.#follow.execute(storeOf(event));
  }
}

export class StoreNoticeSubscriber implements EventSubscriber {
  readonly name = 'tenancy.store_notices';
  readonly events = [subscriptionReminderDue, storeStatusChanged, webhookDisabled];
  readonly #queue: JobQueue;

  constructor(queue: JobQueue) {
    this.#queue = queue;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const notice = this.#noticeOf(event);
    if (notice === null) return;
    // One email per event, however often the event is delivered.
    await enqueueJob(
      this.#queue,
      storeNoticeJob,
      { storeId: storeOf(event), ...notice },
      { jobId: `store-notice-${event.id}` },
    );
  }

  #noticeOf(event: EventEnvelope): Omit<z.input<typeof storeNoticeJob.payload>, 'storeId'> | null {
    if (event.type === subscriptionReminderDue.type) {
      const { date, kind, plan } = subscriptionReminderDue.data.parse(event.data);
      return { date, kind, plan };
    }
    if (event.type === webhookDisabled.type) {
      const { failingSince, host, name } = webhookDisabled.data.parse(event.data);
      return { date: failingSince, kind: 'webhook_off', plan: '', webhook: { name, host } };
    }
    const { to } = storeStatusChanged.data.parse(event.data);
    return to === 'closed' ? { date: event.occurredAt, kind: 'closed', plan: '' } : null;
  }
}

export class StoreNoticeProcessor implements JobProcessor<typeof storeNoticeJob> {
  readonly job = storeNoticeJob;
  readonly #send: Pick<SendStoreNotice, 'execute'>;

  constructor(send: Pick<SendStoreNotice, 'execute'>) {
    this.#send = send;
  }

  async process({
    date,
    storeId,
    ...notice
  }: z.output<typeof storeNoticeJob.payload>): Promise<{ outcome: string }> {
    // Verified boundary: the payload schema requires a UUID.
    const outcome = await this.#send.execute({
      ...notice,
      storeId: storeId as Uuid,
      date: new Date(date),
    });
    return { outcome };
  }
}
