// Orders for an export (ORD-007; P6.7.2), a page at a time in the open unit of work: those the
// order list's filters select, the newest first, each as a whole.
import type { Uuid } from '@sb/core';

import type { OrderListQuery, OrderRepository, TimePosition, WholeOrder } from './ports.ts';

export type ExportedOrder = WholeOrder;

export type OrderExportFilter = Omit<OrderListQuery, 'after' | 'direction' | 'limit'>;

export class OrderTransfer {
  readonly #orders: () => Pick<OrderRepository, 'find' | 'list'>;

  constructor(orders: () => Pick<OrderRepository, 'find' | 'list'>) {
    this.#orders = orders;
  }

  async exportPage(
    filter: OrderExportFilter,
    after: { readonly value: Date; readonly id: Uuid } | null,
    limit: number,
  ): Promise<readonly ExportedOrder[]> {
    const position: TimePosition | null = after === null ? null : { at: after.value, id: after.id };
    const page = await this.#orders().list({
      ...filter,
      after: position,
      direction: 'desc',
      limit,
    });
    const whole: ExportedOrder[] = [];
    for (const { id } of page) {
      const found = await this.#orders().find(id, { lock: false });
      if (found !== null) whole.push(found);
    }
    return whole;
  }
}
