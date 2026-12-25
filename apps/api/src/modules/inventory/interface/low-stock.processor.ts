// The daily digest of what runs out (INV-005): the job comes every hour, and does its work in the
// one that is the morning where the store is.
import { Inject, Injectable } from '@nestjs/common';
import type { Clock, Uuid } from '@sb/core';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { TenantJobProcessor } from '../../../runtime/queue/tenant-job.ts';
import { CLOCK } from '../../../runtime/tokens.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import { LowStock } from '../application/low-stock.ts';
import { lowStockJob } from '../infrastructure/inventory-jobs.ts';

const MORNING = 8;

/** The hour of the day in a time zone, from 0 to 23. */
function hourIn(timeZone: string, now: Date): number {
  const format = new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone });
  return Number(format.format(now));
}

@Injectable()
export class LowStockProcessor extends TenantJobProcessor<typeof lowStockJob.data> {
  readonly job = lowStockJob;
  readonly #lowStock: Pick<LowStock, 'digest'>;
  readonly #stores: { publicStore(id: Uuid): Promise<{ readonly timezone: string } | null> };
  readonly #units: Pick<UnitOfWork, 'context'>;
  readonly #clock: Clock;

  constructor(
    @Inject(LowStock) lowStock: Pick<LowStock, 'digest'>,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'publicStore'>,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(CLOCK) clock: Clock,
  ) {
    super(units);
    this.#lowStock = lowStock;
    this.#stores = stores;
    this.#units = units;
    this.#clock = clock;
  }

  protected async processInStore(): Promise<{ readonly told: number }> {
    const store = await this.#stores.publicStore(this.#units.context.storeId);
    if (store === null || hourIn(store.timezone, this.#clock.now()) !== MORNING) return { told: 0 };
    return { told: await this.#lowStock.digest() };
  }
}
