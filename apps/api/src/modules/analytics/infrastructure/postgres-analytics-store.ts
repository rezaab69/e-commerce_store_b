// `AnalyticsStore` on PostgreSQL (ADR-017; data model §9): the events in monthly partitions, and what
// each day adds up to. In the open unit of work of a store.
import { analyticsEvents, dailyMetrics } from '@sb/db';
import { and, asc, between, desc, eq, sql } from 'drizzle-orm';

import { withinDays } from '../../../runtime/database/store-days.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  AnalyticsEvent,
  AnalyticsStore,
  SourceSessions,
  Traffic,
} from '../application/ports.ts';
import type { Period } from '../domain/periods.ts';

type Metric = (typeof dailyMetrics.metric.enumValues)[number];

const WHOLE_STORE = '';

/** Sessions with an event of one of the types: a step taken counts the steps before it as taken. */
const sessionsWith = (...types: readonly AnalyticsEvent['type'][]) =>
  sql<number>`count(distinct ${analyticsEvents.sessionId}) filter (where ${
    analyticsEvents.type
  } in (${sql.join(
    types.map((type) => sql`${type}`),
    sql`, `,
  )}))`.mapWith(Number);

class PostgresAnalyticsStore extends TenantRepository implements AnalyticsStore {
  async append(event: AnalyticsEvent): Promise<void> {
    await this.tx.insert(analyticsEvents).values({ ...event, storeId: this.storeId });
  }

  async countDay(day: string, timeZone: string, now: Date): Promise<void> {
    const ofDay = and(
      this.ofStore(analyticsEvents.storeId),
      withinDays(analyticsEvents.occurredAt, { from: day, to: day }, timeZone),
    );
    const [totals] = await this.tx
      .select({
        visitors: sql<number>`count(distinct ${analyticsEvents.visitorId})`.mapWith(Number),
        sessions: sql<number>`count(distinct ${analyticsEvents.sessionId})`.mapWith(Number),
        page_views:
          sql<number>`count(*) filter (where ${analyticsEvents.type} in ('page_view', 'product_view'))`.mapWith(
            Number,
          ),
        product_sessions: sessionsWith(
          'product_view',
          'add_to_cart',
          'checkout_started',
          'purchase',
        ),
        cart_sessions: sessionsWith('add_to_cart', 'checkout_started', 'purchase'),
        checkout_sessions: sessionsWith('checkout_started', 'purchase'),
        purchase_sessions: sessionsWith('purchase'),
      })
      .from(analyticsEvents)
      .where(ofDay);
    const sources = await this.tx
      .select({
        source: analyticsEvents.source,
        sessions: sql<number>`count(distinct ${analyticsEvents.sessionId})`.mapWith(Number),
      })
      .from(analyticsEvents)
      .where(ofDay)
      .groupBy(analyticsEvents.source);
    // Verified boundary: the keys of the selection above are metrics.
    const counted = Object.entries(totals ?? {}) as [Metric, number][];
    const rows = [
      ...counted.map(([metric, value]) => ({ metric, dimension: WHOLE_STORE, value })),
      ...sources.map(({ source, sessions }) => ({
        metric: 'source_sessions' as const,
        dimension: source,
        value: sessions,
      })),
    ].filter(({ value }) => value > 0);
    await this.tx
      .delete(dailyMetrics)
      .where(and(this.ofStore(dailyMetrics.storeId), eq(dailyMetrics.date, day)));
    if (rows.length === 0) return;
    await this.tx
      .insert(dailyMetrics)
      .values(rows.map((row) => ({ ...row, storeId: this.storeId, date: day, updatedAt: now })));
  }

  async sessionsByDay(period: Period): Promise<ReadonlyMap<string, number>> {
    const rows = await this.tx
      .select({ date: dailyMetrics.date, sessions: dailyMetrics.value })
      .from(dailyMetrics)
      .where(and(this.#of(period), eq(dailyMetrics.metric, 'sessions')));
    return new Map(rows.map(({ date, sessions }) => [date, sessions]));
  }

  async traffic(period: Period): Promise<Traffic> {
    const rows = await this.tx
      .select({
        metric: dailyMetrics.metric,
        value: sql<number>`sum(${dailyMetrics.value})`.mapWith(Number),
      })
      .from(dailyMetrics)
      .where(and(this.#of(period), eq(dailyMetrics.dimension, WHOLE_STORE)))
      .groupBy(dailyMetrics.metric);
    const values = new Map(rows.map(({ metric, value }) => [metric, value]));
    const of = (metric: Metric) => values.get(metric) ?? 0;
    return {
      sessions: of('sessions'),
      viewedProduct: of('product_sessions'),
      addedToCart: of('cart_sessions'),
      startedCheckout: of('checkout_sessions'),
      purchased: of('purchase_sessions'),
    };
  }

  sources(period: Period, limit: number): Promise<readonly SourceSessions[]> {
    const sessions = sql<number>`sum(${dailyMetrics.value})`.mapWith(Number);
    return this.tx
      .select({ source: dailyMetrics.dimension, sessions })
      .from(dailyMetrics)
      .where(and(this.#of(period), eq(dailyMetrics.metric, 'source_sessions')))
      .groupBy(dailyMetrics.dimension)
      .orderBy(desc(sessions), asc(dailyMetrics.dimension))
      .limit(limit);
  }

  #of({ from, to }: Period) {
    return and(this.ofStore(dailyMetrics.storeId), between(dailyMetrics.date, from, to));
  }
}

export function analyticsStoreOf(units: Pick<UnitOfWork, 'scope'>): () => AnalyticsStore {
  return () => new PostgresAnalyticsStore(units.scope);
}
