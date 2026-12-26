// The dashboard and the reports of the Admin API (ANL-001, ANL-002). The tenant interceptor has
// admitted the caller and opened the store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import {
  ANALYTICS_RANGE_MAX_DAYS,
  getAnalyticsOverview,
  getAnalyticsReport,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import {
  appError,
  type CurrencyCode,
  encodeTypeId,
  ID_PREFIXES,
  invariant,
  type Uuid,
  validationError,
} from '@sb/core';

import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { EntitlementsService } from '../../billing/index.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import { ShowOverview } from '../application/overview.ts';
import { ShowReports } from '../application/reports.ts';
import { daysOf, type Period } from '../domain/periods.ts';

const REPORTS = 'analytics.reports';

function checkPeriod(period: Period): void {
  const { length } = daysOf(period);
  if (length >= 1 && length <= ANALYTICS_RANGE_MAX_DAYS) return;
  const message = `The last day is the first or one of the ${String(ANALYTICS_RANGE_MAX_DAYS - 1)} after it.`;
  throw new AppErrorException(validationError([{ path: 'to', code: 'invalid_range', message }]));
}

@Controller()
export class AnalyticsController {
  readonly #overview: ShowOverview;
  readonly #reports: ShowReports;
  readonly #stores: Pick<StoreDirectory, 'publicStore'>;
  readonly #entitlements: Pick<EntitlementsService, 'has'>;

  constructor(
    @Inject(ShowOverview) overview: ShowOverview,
    @Inject(ShowReports) reports: ShowReports,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'publicStore'>,
    @Inject(EntitlementsService) entitlements: Pick<EntitlementsService, 'has'>,
  ) {
    this.#overview = overview;
    this.#reports = reports;
    this.#stores = stores;
    this.#entitlements = entitlements;
  }

  async #storeOf(
    storeId: Uuid,
  ): Promise<{ readonly timeZone: string; readonly currency: CurrencyCode }> {
    const store = await this.#stores.publicStore(storeId);
    invariant(store !== null, `Store ${storeId} is not in the registry`);
    // Verified boundary: a store is created in a currency the platform knows.
    return { timeZone: store.timezone, currency: store.currencyCode as CurrencyCode };
  }

  @Endpoint(getAnalyticsOverview)
  async overview(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { query }: RouteInput<typeof getAnalyticsOverview>,
  ): Promise<RouteReplyBody<typeof getAnalyticsOverview, 200>> {
    checkPeriod(query);
    const { currency, timeZone } = await this.#storeOf(storeId);
    const { previousPeriod, days, previousDays, funnel, topProducts, topSources, ...figures } =
      await this.#overview.execute(query, timeZone, currency);
    return {
      ...query,
      previousFrom: previousPeriod.from,
      previousTo: previousPeriod.to,
      currency,
      ...figures,
      days: [...days],
      previousDays: [...previousDays],
      funnel: { ...funnel },
      topProducts: topProducts.map((product) => ({
        ...product,
        productId: encodeTypeId(ID_PREFIXES.product, product.productId),
      })),
      topSources: [...topSources],
    };
  }

  @Endpoint(getAnalyticsReport)
  async report(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { params: { report }, query }: RouteInput<typeof getAnalyticsReport>,
  ): Promise<RouteReplyBody<typeof getAnalyticsReport, 200>> {
    checkPeriod(query);
    if (!(await this.#entitlements.has(storeId, REPORTS))) {
      throw new AppErrorException(
        appError('plan_limit_exceeded', 'Your plan does not include reports.', {
          meta: { entitlement: REPORTS },
        }),
      );
    }
    const { currency, timeZone } = await this.#storeOf(storeId);
    const asked = { period: query, timeZone, currency };
    const { columns, rows, isTruncated } = await this.#reports.execute(report, asked);
    return {
      report,
      ...query,
      currency,
      columns: columns.map((column) => ({ ...column })),
      rows: rows.map((row) => [...row]),
      isTruncated,
    };
  }
}
