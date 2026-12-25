// `inventory.stock_low` (INV-005): the emails to staff are logged and queued here.
import { type EventEnvelope, stockLow } from '@sb/contracts';
import type { Uuid } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { AnnounceLowStock } from '../application/announcing.ts';

export class LowStockSubscriber implements EventSubscriber {
  readonly name = 'notifications.low_stock';
  readonly events = [stockLow];
  readonly #announce: Pick<AnnounceLowStock, 'execute'>;
  readonly #units: Pick<UnitOfWork, 'context'>;

  constructor(announce: Pick<AnnounceLowStock, 'execute'>, units: Pick<UnitOfWork, 'context'>) {
    this.#announce = announce;
    this.#units = units;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { digestId } = stockLow.data.parse(event.data);
    // Verified boundary: the contract checked that it is a UUID.
    await this.#announce.execute(this.#units.context.storeId, digestId as Uuid);
  }
}
