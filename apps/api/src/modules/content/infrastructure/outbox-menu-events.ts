// `menu.created`, `menu.updated` and `menu.deleted` into the outbox of the current unit of work,
// with the merchant who acted as actor, or the system while a store is provisioned.
import { menuCreated, menuDeleted, menuUpdated } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { MenuEventKind, MenuEvents } from '../application/ports.ts';

const DEFINITIONS = { created: menuCreated, updated: menuUpdated, deleted: menuDeleted } as const;

export class OutboxMenuEvents implements MenuEvents {
  readonly #units: UnitOfWork;

  constructor(units: UnitOfWork) {
    this.#units = units;
  }

  async record(
    kind: MenuEventKind,
    menu: { readonly id: Uuid; readonly handle: string },
    occurredAt: Date,
  ): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Menu events are recorded in a unit of work');
    const { context } = this.#units;
    await recordEvent(transaction, DEFINITIONS[kind], {
      aggregateId: menu.id,
      storeId: context.storeId,
      actor:
        context.actor.kind === 'user'
          ? { type: 'user', id: context.actor.userId }
          : { type: 'system', id: null },
      occurredAt,
      data: { menuId: encodeTypeId(ID_PREFIXES.menu, menu.id), handle: menu.handle },
    });
  }
}
