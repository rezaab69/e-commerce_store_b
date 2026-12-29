// An event of a store that its programs may want to hear of (API-005): one delivery for each webhook
// that asked for it, in the transaction in which the event is handled, so none is lost or made twice.
import type { EventEnvelope } from '@sb/contracts';
import type { Uuid } from '@sb/core';

import type { DeliveryRecord, WebhookDependencies } from './ports.ts';

export function newDelivery(
  { clock, ids }: Pick<WebhookDependencies, 'clock' | 'ids'>,
  webhookId: Uuid,
  {
    eventId,
    topic,
    payload,
    replayOf = null,
  }: Pick<DeliveryRecord, 'eventId' | 'topic' | 'payload'> & { readonly replayOf?: Uuid | null },
): DeliveryRecord {
  const now = clock.now();
  return {
    id: ids.next(),
    webhookId,
    eventId,
    topic,
    payload,
    status: 'queued',
    attempts: 0,
    responseStatus: null,
    failure: null,
    durationMs: null,
    replayOf,
    createdAt: now,
    lastAttemptAt: null,
    nextAttemptAt: now,
  };
}

export class QueueDeliveries {
  readonly #deps: WebhookDependencies & {
    /** Whether the store's plan has `api.access`. */
    readonly isIncluded: (storeId: Uuid) => Promise<boolean>;
  };

  constructor(
    deps: WebhookDependencies & { readonly isIncluded: (storeId: Uuid) => Promise<boolean> },
  ) {
    this.#deps = deps;
  }

  /** How many webhooks are told. */
  async execute(storeId: Uuid, eventId: Uuid, event: EventEnvelope): Promise<number> {
    const listening = await this.#deps.webhooks().listening(event.type);
    if (listening.length === 0 || !(await this.#deps.isIncluded(storeId))) return 0;
    const payload = JSON.stringify(event);
    await this.#deps
      .deliveries()
      .insert(
        listening.map((id) => newDelivery(this.#deps, id, { eventId, topic: event.type, payload })),
      );
    for (const id of listening) await this.#deps.requestSending(id);
    return listening.length;
  }
}
