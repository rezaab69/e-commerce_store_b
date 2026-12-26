// The dashboard (P6.4.3; ANL-001): the period's key figures beside those of the days before it. Sales
// are read from the orders each time, so that they equal the ledger for any period; visits come
// from what was counted. In the store's open unit of work.
import type { CurrencyCode, Money, Uuid } from '@sb/core';
import { money } from '@sb/core';
import { averageMoney, sumMoney } from '@sb/pricing';

import type { OrderReports, SalesRecord } from '../../orders/index.ts';
import { daysOf, type Period, previousPeriod, shareBps } from '../domain/periods.ts';
import type { AnalyticsStore, SourceSessions, Traffic } from './ports.ts';

const TOP_PRODUCTS = 10;
const TOP_SOURCES = 10;

interface Compared<T> {
  readonly current: T;
  readonly previous: T;
}

interface DayFigures {
  readonly date: string;
  readonly sales: Money;
  readonly orders: number;
  readonly sessions: number;
}

interface Figures {
  readonly sales: Money;
  readonly orders: number;
  readonly traffic: Traffic;
  readonly days: readonly DayFigures[];
}

export interface Overview {
  readonly previousPeriod: Period;
  readonly sales: Compared<Money>;
  readonly orders: Compared<number>;
  readonly averageOrderValue: Compared<Money | null>;
  readonly sessions: Compared<number>;
  readonly conversionBps: Compared<number | null>;
  readonly days: readonly DayFigures[];
  readonly previousDays: readonly DayFigures[];
  readonly funnel: Traffic;
  readonly topProducts: readonly {
    readonly productId: Uuid;
    readonly title: string;
    readonly quantity: number;
    readonly sales: Money;
  }[];
  readonly topSources: readonly SourceSessions[];
}

export interface OverviewDependencies {
  readonly orders: () => Pick<OrderReports, 'byDay' | 'byProduct'>;
  readonly store: () => Pick<AnalyticsStore, 'sessionsByDay' | 'sources' | 'traffic'>;
}

export class ShowOverview {
  readonly #deps: OverviewDependencies;

  constructor(deps: OverviewDependencies) {
    this.#deps = deps;
  }

  async execute(period: Period, timeZone: string, currency: CurrencyCode): Promise<Overview> {
    const before = previousPeriod(period);
    // One connection, one question after another.
    const current = await this.#figures(period, timeZone, currency);
    const previous = await this.#figures(before, timeZone, currency);
    const products = await this.#deps.orders().byProduct(period, timeZone, TOP_PRODUCTS);
    const topSources = await this.#deps.store().sources(period, TOP_SOURCES);
    const compared = <T>(read: (figures: Figures) => T): Compared<T> => ({
      current: read(current),
      previous: read(previous),
    });
    return {
      previousPeriod: before,
      sales: compared(({ sales }) => sales),
      orders: compared(({ orders }) => orders),
      averageOrderValue: compared(({ sales, orders }) => averageMoney(sales, orders)),
      sessions: compared(({ traffic }) => traffic.sessions),
      conversionBps: compared(({ traffic }) => shareBps(traffic.purchased, traffic.sessions)),
      days: current.days,
      previousDays: previous.days,
      funnel: current.traffic,
      topProducts: products.map(({ productId, title, quantity, sales }) => ({
        productId,
        title,
        quantity,
        sales: money(sales, currency),
      })),
      topSources,
    };
  }

  async #figures(period: Period, timeZone: string, currency: CurrencyCode): Promise<Figures> {
    const sold = new Map<string, SalesRecord>(
      (await this.#deps.orders().byDay(period, timeZone)).map(({ date, ...day }) => [date, day]),
    );
    const sessions = await this.#deps.store().sessionsByDay(period);
    const traffic = await this.#deps.store().traffic(period);
    const days = daysOf(period).map((date) => ({
      date,
      sales: money(sold.get(date)?.sales ?? 0, currency),
      orders: sold.get(date)?.orders ?? 0,
      sessions: sessions.get(date) ?? 0,
    }));
    return {
      sales: sumMoney(
        currency,
        days.map(({ sales }) => sales),
      ),
      orders: days.reduce((sum, { orders }) => sum + orders, 0),
      traffic,
      days,
    };
  }
}
