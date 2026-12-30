// An event of a store that its programs may want to hear of (API-005): one delivery for each webhook
// that asked for it, in the transaction in which the event is handled, so none is lost or made twice.
import type { EventEnvelope } from '@sb/contracts';
import type { Uuid } from '@sb/core';

import type { AppAddresses, DeliveryRecord, WebhookDependencies } from './ports.ts';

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

export interface QueueingDependencies extends WebhookDependencies {
  readonly apps: Pick<AppAddresses, 'of'>;
  /** Whether the store's plan has `api.access`. */
  readonly isIncluded: (storeId: Uuid) => Promise<boolean>;
}

export class QueueDeliveries {
  readonly #deps: QueueingDependencies;

  constructor(deps: QueueingDependencies) {
    this.#deps = deps;
  }

  /** How many webhooks are told. */
  async execute(storeId: Uuid, eventId: Uuid, event: EventEnvelope): Promise<number> {
    const own = await this.#deps.webhooks().listening(event.type);
    const apps = await this.#apps(event.type);
    if (own.length + apps.length === 0) return 0;
    // An app of a partner is no part of the merchant's plan.
    const isIncluded = await this.#deps.isIncluded(storeId);
    const listening = [
      ...(isIncluded ? own : []),
      ...apps.filter(({ kind }) => isIncluded || kind === 'partner').map(({ id }) => id),
    ];
    if (listening.length === 0) return 0;
    const payload = JSON.stringify(event);
    await this.#deps
      .deliveries()
      .insert(
        listening.map((id) => newDelivery(this.#deps, id, { eventId, topic: event.type, payload })),
      );
    for (const id of listening) await this.#deps.requestSending(id);
    return listening.length;
  }

  async #apps(
    topic: string,
  ): Promise<readonly { readonly id: Uuid; readonly kind: 'custom' | 'partner' }[]> {
    const webhooks = await this.#deps.webhooks().ofApps();
    if (webhooks.length === 0) return [];
    const addresses = await this.#deps.apps.of(
      webhooks.map(({ appInstallationId }) => appInstallationId),
    );
    return webhooks.flatMap(({ appInstallationId, id }) => {
      const address = addresses.get(appInstallationId);
      return address?.topics.includes(topic) === true ? [{ id, kind: address.kind }] : [];
    });
  }
}
