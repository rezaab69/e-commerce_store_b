// `inventory.level_changed` and `inventory.stock_low` into the outbox of the current unit of work. The catalog's variants
// need no adapter: catalog's `CatalogVariants` (through its index) is the `InventoryVariants` port.
import { inventoryLevelChanged, stockLow } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { InventoryActor, LevelEvents, LevelRecord } from '../application/ports.ts';
import type { LowStockDependencies } from '../application/low-stock.ts';
import { availableOf } from '../domain/stock.ts';

export class OutboxLevelEvents implements LevelEvents {
  readonly #units: UnitOfWork;

  constructor(units: UnitOfWork) {
    this.#units = units;
  }

  async record(level: LevelRecord, actor: InventoryActor, occurredAt: Date): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Level events are recorded in a unit of work');
    await recordEvent(transaction, inventoryLevelChanged, {
      // The variant's events keep their order: one location per variant in v1.
      aggregateId: level.variantId,
      storeId: this.#units.context.storeId,
      actor,
      occurredAt,
      data: {
        variantId: encodeTypeId(ID_PREFIXES.variant, level.variantId),
        locationId: encodeTypeId(ID_PREFIXES.location, level.locationId),
        onHand: level.onHand,
        available: availableOf(level),
      },
    });
  }
}

export function stockLowEvent(
  units: Pick<UnitOfWork, 'controlTransaction' | 'context'>,
): LowStockDependencies['told'] {
  return async ({ id, variantIds, count }, occurredAt) => {
    const transaction = units.controlTransaction();
    invariant(transaction !== undefined, 'A digest is recorded in a unit of work');
    const { storeId } = units.context;
    await recordEvent(transaction, stockLow, {
      aggregateId: storeId,
      storeId,
      actor: { type: 'system', id: null },
      occurredAt,
      data: {
        digestId: id,
        variantIds: variantIds.map((variantId) => encodeTypeId(ID_PREFIXES.variant, variantId)),
        count,
      },
    });
  };
}
