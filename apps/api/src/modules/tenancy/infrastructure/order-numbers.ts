// The numbers of a store's orders (TEN-005): one after another in each store, written with the
// prefix and suffix of the day. For the orders module, in the open unit that writes the order: the
// counter's row stays locked until it commits, so orders of one store are numbered in turn and a
// number is never skipped for an order that was not made.
import { invariant } from '@sb/core';
import { storeCounters, storeSettings } from '@sb/db';
import { and, eq, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';

class OrderCounter extends TenantRepository {
  async next(): Promise<{ readonly number: number; readonly name: string }> {
    const [counter] = await this.tx
      .update(storeCounters)
      .set({ value: sql`${storeCounters.value} + 1` })
      .where(and(this.ofStore(storeCounters.storeId), eq(storeCounters.key, 'order_number')))
      .returning({ value: storeCounters.value });
    const [format] = await this.tx
      .select({ prefix: storeSettings.orderNumberPrefix, suffix: storeSettings.orderNumberSuffix })
      .from(storeSettings)
      .where(this.ofStore(storeSettings.storeId));
    invariant(counter !== undefined && format !== undefined, 'A store is provisioned with both');
    return {
      number: counter.value,
      name: `${format.prefix}${String(counter.value)}${format.suffix}`,
    };
  }
}

export class OrderNumbers {
  readonly #units: Pick<UnitOfWork, 'scope'>;

  constructor(units: Pick<UnitOfWork, 'scope'>) {
    this.#units = units;
  }

  /** The next number, and how people read it. */
  next(): Promise<{ readonly number: number; readonly name: string }> {
    return new OrderCounter(this.#units.scope).next();
  }
}
