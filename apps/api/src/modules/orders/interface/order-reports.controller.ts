// The report of discounts (DSC-006; P6.2.4): how often each was used, what it took off, and what the
// orders that have it brought in. It is made from the orders, so it is here and not with the
// discounts, which orders outlive.
import { Controller, Inject } from '@nestjs/common';
import {
  DISCOUNT_REPORT_MAX,
  getDiscountReport,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, validationError } from '@sb/core';

import { daysIn } from '../../../runtime/database/store-days.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import type { OrderReports } from '../application/ports.ts';

export const ORDER_REPORTS = Symbol('ORDER_REPORTS');

const RANGE_MAX_DAYS = 366;

@Controller()
export class OrderReportsController {
  readonly #reports: () => OrderReports;
  readonly #stores: Pick<StoreDirectory, 'publicStore'>;

  constructor(
    @Inject(ORDER_REPORTS) reports: () => OrderReports,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'publicStore'>,
  ) {
    this.#reports = reports;
    this.#stores = stores;
  }

  @Endpoint(getDiscountReport)
  async discounts(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { query }: RouteInput<typeof getDiscountReport>,
  ): Promise<RouteReplyBody<typeof getDiscountReport, 200>> {
    const days = daysIn(query);
    if (days < 1 || days > RANGE_MAX_DAYS) {
      const message = `The last day is the first or one of the ${String(RANGE_MAX_DAYS - 1)} after it.`;
      throw new AppErrorException(
        validationError([{ path: 'to', code: 'invalid_range', message }]),
      );
    }
    const store = await this.#stores.publicStore(storeId);
    invariant(store !== null, `Store ${storeId} is not in the registry`);
    const { currencyCode: currency, timezone } = store;
    const used = await this.#reports().discountUsage(query, timezone, DISCOUNT_REPORT_MAX);
    return {
      ...query,
      currency,
      data: used.map(({ discountId, discountTotal, revenue, ...row }) => ({
        ...row,
        discountId: discountId === null ? null : encodeTypeId(ID_PREFIXES.discount, discountId),
        discountTotal: { amount: discountTotal, currency },
        revenue: { amount: revenue, currency },
      })),
    };
  }
}
