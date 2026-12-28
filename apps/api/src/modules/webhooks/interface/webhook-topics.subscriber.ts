// Every event of the topic catalog (API-005): a delivery for each of the store's webhooks that want it.
import { type EventEnvelope, WEBHOOK_TOPICS } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { QueueDeliveries } from '../application/queueing.ts';

export class WebhookTopicsSubscriber implements EventSubscriber {
  readonly name = 'webhooks.queue_deliveries';
  readonly events = WEBHOOK_TOPICS.map(({ event }) => event);
  readonly #deliveries: Pick<QueueDeliveries, 'execute'>;
  readonly #units: Pick<UnitOfWork, 'context'>;

  constructor(deliveries: Pick<QueueDeliveries, 'execute'>, units: Pick<UnitOfWork, 'context'>) {
    this.#deliveries = deliveries;
    this.#units = units;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const id = decodeTypeId(ID_PREFIXES.event, event.id);
    if (!id.ok) throw new UnrecoverableError(`${event.id} is no event identifier`);
    await this.#deliveries.execute(this.#units.context.storeId, id.value, event);
  }
}
