// The reports (P6.4.4; ANL-002): each a table of a few columns, which the admin shows and writes as a
// CSV file. Sales come from the orders, the collections of a product and the stock are those of
// now, and visits come from what was counted. In the store's open unit of work.
import type { ANALYTICS_COLUMNS, ANALYTICS_REPORTS } from '@sb/contracts';
import type { CurrencyCode, Uuid } from '@sb/core';
import { money } from '@sb/core';
import { sumMoney } from '@sb/pricing';

import type { OrderReports } from '../../orders/index.ts';
import type { Period } from '../domain/periods.ts';
import type { AnalyticsStore } from './ports.ts';

export type ReportName = (typeof ANALYTICS_REPORTS)[number];

interface Column {
  readonly name: (typeof ANALYTICS_COLUMNS)[number];
  readonly type: 'text' | 'day' | 'country' | 'code' | 'count' | 'money';
}

type Cell = string | number | null;

export interface Report {
  readonly columns: readonly Column[];
  readonly rows: readonly (readonly Cell[])[];
  readonly isTruncated: boolean;
}

interface StockLevel {
  readonly variantId: Uuid;
  readonly productTitle: string;
  readonly variantTitle: string;
  readonly sku: string | null;
  readonly onHand: number;
  readonly available: number;
}

export interface ReportDependencies {
  readonly orders: () => OrderReports;
  readonly store: () => Pick<AnalyticsStore, 'sources'>;
  readonly catalog: {
    collectionsOf(
      productIds: readonly Uuid[],
    ): Promise<
      readonly { readonly productId: Uuid; readonly collectionId: Uuid; readonly title: string }[]
    >;
  };
  readonly inventory: {
    locations(): Promise<readonly { readonly id: Uuid }[]>;
    levels(
      locationId: Uuid,
      after: Uuid | null,
      limit: number,
    ): Promise<{ readonly levels: readonly StockLevel[]; readonly last: Uuid | null }>;
  };
  /** Rows, at most. */
  readonly max: number;
}

interface Asked {
  readonly period: Period;
  readonly timeZone: string;
  readonly currency: CurrencyCode;
}

const STOCK_PAGE = 500;

const text = (name: Column['name']): Column => ({ name, type: 'text' });
const code = (name: Column['name']): Column => ({ name, type: 'code' });
const count = (name: Column['name']): Column => ({ name, type: 'count' });
const amount = (name: Column['name']): Column => ({ name, type: 'money' });

const ORDERS_AND_SALES = [count('orders'), amount('sales')] as const;

export class ShowReports {
  readonly #deps: ReportDependencies;
  readonly #reports: Readonly<
    Record<ReportName, (asked: Asked) => Promise<Omit<Report, 'isTruncated'>>>
  >;

  constructor(deps: ReportDependencies) {
    this.#deps = deps;
    this.#reports = {
      sales_by_day: async ({ period, timeZone }) => ({
        columns: [{ name: 'day', type: 'day' }, ...ORDERS_AND_SALES],
        rows: (await deps.orders().byDay(period, timeZone)).map(({ date, orders, sales }) => [
          date,
          orders,
          sales,
        ]),
      }),
      sales_by_product: async ({ period, timeZone }) => ({
        columns: [text('product'), count('quantity'), count('refundedQuantity'), amount('sales')],
        rows: (await deps.orders().byProduct(period, timeZone, deps.max + 1)).map(
          ({ title, quantity, refundedQuantity, sales }) => [
            title,
            quantity,
            refundedQuantity,
            sales,
          ],
        ),
      }),
      sales_by_collection: (asked) => this.#byCollection(asked),
      sales_by_discount: async ({ period, timeZone }) => ({
        columns: [
          text('code'),
          text('discount'),
          count('orders'),
          amount('discountTotal'),
          amount('sales'),
        ],
        rows: (await deps.orders().discountUsage(period, timeZone, deps.max + 1)).map((used) => [
          used.code,
          used.title,
          used.ordersCount,
          used.discountTotal,
          used.revenue,
        ]),
      }),
      sales_by_country: async ({ period, timeZone }) => ({
        columns: [{ name: 'country', type: 'country' }, ...ORDERS_AND_SALES],
        rows: (await deps.orders().byCountry(period, timeZone)).map(({ key, orders, sales }) => [
          key === '' ? null : key,
          orders,
          sales,
        ]),
      }),
      sales_by_channel: async ({ period, timeZone }) => ({
        columns: [code('channel'), ...ORDERS_AND_SALES],
        rows: (await deps.orders().byChannel(period, timeZone)).map(({ key, orders, sales }) => [
          key,
          orders,
          sales,
        ]),
      }),
      sales_by_source: async ({ period, timeZone }) => ({
        columns: [text('source'), text('medium'), text('campaign'), ...ORDERS_AND_SALES],
        rows: (await deps.orders().bySource(period, timeZone, deps.max + 1)).map(
          ({ source, medium, campaign, orders, sales }) => [
            source,
            medium,
            campaign,
            orders,
            sales,
          ],
        ),
      }),
      customers: async ({ period, timeZone }) => ({
        columns: [code('customerType'), count('customers'), ...ORDERS_AND_SALES],
        rows: (await deps.orders().byCustomerType(period, timeZone)).map(
          ({ key, customers, orders, sales }) => [key, customers, orders, sales],
        ),
      }),
      sessions_by_source: async ({ period }) => ({
        columns: [text('source'), count('sessions')],
        rows: (await deps.store().sources(period, deps.max + 1)).map(({ source, sessions }) => [
          source,
          sessions,
        ]),
      }),
      inventory: (asked) => this.#inventory(asked),
    };
  }

  async execute(report: ReportName, asked: Asked): Promise<Report> {
    const { columns, rows } = await this.#reports[report](asked);
    const { max } = this.#deps;
    return { columns, rows: rows.slice(0, max), isTruncated: rows.length > max };
  }

  /** A product in several collections counts in each; one in none is a row of its own. */
  async #byCollection({ period, timeZone, currency }: Asked): Promise<Omit<Report, 'isTruncated'>> {
    const { catalog, max, orders } = this.#deps;
    const sold = await orders().byProduct(period, timeZone, max);
    const memberships = Map.groupBy(
      await catalog.collectionsOf(sold.map(({ productId }) => productId)),
      ({ productId }) => productId,
    );
    interface Share {
      readonly product: (typeof sold)[number];
      readonly key: Uuid | null;
      readonly title: string | null;
    }
    const groups = Map.groupBy(
      sold.flatMap((product): readonly Share[] => {
        const collections = memberships.get(product.productId);
        return collections === undefined
          ? [{ product, key: null, title: null }]
          : collections.map(({ collectionId, title }) => ({ product, key: collectionId, title }));
      }),
      ({ key }) => key,
    );
    return {
      columns: [text('collection'), count('quantity'), amount('sales')],
      rows: [...groups.values()]
        .map((group) => ({
          title: group[0]?.title ?? null,
          quantity: group.reduce((sum, { product }) => sum + product.quantity, 0),
          sales: sumMoney(
            currency,
            group.map(({ product }) => money(product.sales, currency)),
          ).amount,
        }))
        .toSorted((a, b) => b.sales - a.sales)
        .map(({ title, quantity, sales }) => [title, quantity, sales]),
    };
  }

  /** The stock of now over all locations, beside what was sold in the period. */
  async #inventory({ period, timeZone }: Asked): Promise<Omit<Report, 'isTruncated'>> {
    const { inventory, max, orders } = this.#deps;
    const stock = new Map<Uuid, StockLevel>();
    for (const { id } of await inventory.locations()) {
      let after: Uuid | null = null;
      do {
        const page = await inventory.levels(id, after, STOCK_PAGE);
        for (const level of page.levels) {
          const before = stock.get(level.variantId);
          stock.set(level.variantId, {
            ...level,
            onHand: level.onHand + (before?.onHand ?? 0),
            available: level.available + (before?.available ?? 0),
          });
        }
        after = page.last;
      } while (after !== null && stock.size <= max);
    }
    const sold = await orders().unitsSold(period, timeZone);
    return {
      columns: [
        text('product'),
        text('variant'),
        text('sku'),
        count('onHand'),
        count('available'),
        count('quantity'),
      ],
      rows: [...stock.values()]
        .map((level) => ({ level, units: sold.get(level.variantId) ?? 0 }))
        .toSorted(
          (a, b) =>
            b.units - a.units || a.level.productTitle.localeCompare(b.level.productTitle, 'en'),
        )
        .map(({ level, units }) => [
          level.productTitle,
          level.variantTitle,
          level.sku,
          level.onHand,
          level.available,
          units,
        ]),
    };
  }
}
