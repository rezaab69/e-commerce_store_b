// Reports over the order ledger (DSC-006), in the open unit of work of a store: grouped by the
// database, from the snapshots the orders keep. An order counts from the day it was placed, in the
// store's time zone, unless it was cancelled or is a test; its revenue is its total less its refunds.
import type { Uuid } from '@sb/core';
import { orderDiscountLines, orderLines, orders } from '@sb/db';
import { and, asc, desc, eq, ne, type SQL, sql } from 'drizzle-orm';

import { type DayRange, withinDays } from '../../../runtime/database/store-days.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DiscountUsageRecord, OrderReports } from '../application/ports.ts';

const count = sql<number>`count(*)`.mapWith(Number);
const revenue = sql<number>`sum(${orders.totalAmount} - ${orders.refundedAmount})`.mapWith(Number);

class PostgresOrderReports extends TenantRepository implements OrderReports {
  #sales(range: DayRange, timeZone: string): SQL | undefined {
    return and(
      this.ofStore(orders.storeId),
      ne(orders.status, 'cancelled'),
      // A held payment that was given up (PAY-009): nothing was sold until it is cancelled or paid.
      ne(orders.financialStatus, 'voided'),
      eq(orders.isTest, false),
      withinDays(orders.placedAt, range, timeZone),
    );
  }

  async discountUsage(
    range: DayRange,
    timeZone: string,
    limit: number,
  ): Promise<readonly DiscountUsageRecord[]> {
    const { discountId, code, title, amount } = orderDiscountLines;
    // The newest order says what the discount is called now.
    const latest = (column: typeof code | typeof title) =>
      sql<
        string | null
      >`(array_agg(${column} order by ${orders.placedAt} desc, ${orders.id} desc))[1]`;
    const rows = await this.tx
      .select({
        discountId,
        code: latest(code),
        title: latest(title),
        ordersCount: count,
        discountTotal: sql<number>`sum(${amount})`.mapWith(Number),
        revenue,
      })
      .from(orderDiscountLines)
      .innerJoin(
        orders,
        and(
          eq(orders.storeId, orderDiscountLines.storeId),
          eq(orders.id, orderDiscountLines.orderId),
        ),
      )
      .where(and(this.ofStore(orderDiscountLines.storeId), this.#sales(range, timeZone)))
      .groupBy(discountId)
      .orderBy(desc(revenue), discountId)
      .limit(limit);
    return rows.map((row) => ({
      ...row,
      // Verified boundary: identifiers are the UUIDs the database holds.
      discountId: row.discountId as Uuid | null,
      code: row.code ?? '',
      title: row.title ?? '',
    }));
  }

  async byDay(
    range: DayRange,
    timeZone: string,
  ): Promise<
    readonly { readonly date: string; readonly orders: number; readonly sales: number }[]
  > {
    const date = sql<string>`((${orders.placedAt} at time zone ${timeZone})::date)::text`;
    return this.tx
      .select({ date: date.as('date'), orders: count, sales: revenue })
      .from(orders)
      .where(this.#sales(range, timeZone))
      .groupBy(sql`1`)
      .orderBy(sql`1`);
  }

  async byProduct(
    range: DayRange,
    timeZone: string,
    limit: number,
  ): ReturnType<OrderReports['byProduct']> {
    const sales = sql<number>`sum(${orderLines.totalAmount})`.mapWith(Number);
    const rows = await this.tx
      .select({
        productId: orderLines.productId,
        // Of the newest order: an identifier says when it was made.
        title: sql<string>`(array_agg(${orderLines.title} order by ${orders.id} desc))[1]`,
        quantity: sql<number>`sum(${orderLines.quantity})`.mapWith(Number),
        refundedQuantity: sql<number>`sum(${orderLines.refundedQuantity})`.mapWith(Number),
        sales,
      })
      .from(orderLines)
      .innerJoin(orders, this.#ofOrder())
      .where(and(this.ofStore(orderLines.storeId), this.#sales(range, timeZone)))
      .groupBy(orderLines.productId)
      .orderBy(desc(sales), asc(orderLines.productId))
      .limit(limit);
    return rows.map((row) => ({ ...row, productId: row.productId as Uuid }));
  }

  async unitsSold(range: DayRange, timeZone: string): Promise<ReadonlyMap<Uuid, number>> {
    const rows = await this.tx
      .select({
        variantId: orderLines.variantId,
        units: sql<number>`sum(${orderLines.quantity} - ${orderLines.refundedQuantity})`.mapWith(
          Number,
        ),
      })
      .from(orderLines)
      .innerJoin(orders, this.#ofOrder())
      .where(and(this.ofStore(orderLines.storeId), this.#sales(range, timeZone)))
      .groupBy(orderLines.variantId);
    return new Map(rows.map(({ variantId, units }) => [variantId as Uuid, units]));
  }

  byCountry(range: DayRange, timeZone: string): ReturnType<OrderReports['byCountry']> {
    const { billingAddress, shippingAddress } = orders;
    return this.#byKey(
      sql<string>`coalesce(${shippingAddress} ->> 'countryCode', ${billingAddress} ->> 'countryCode', '')`,
      range,
      timeZone,
    );
  }

  byChannel(range: DayRange, timeZone: string): ReturnType<OrderReports['byChannel']> {
    return this.#byKey(sql<string>`${orders.channel}`, range, timeZone);
  }

  async bySource(
    range: DayRange,
    timeZone: string,
    limit: number,
  ): ReturnType<OrderReports['bySource']> {
    const part = (name: string) =>
      sql<string | null>`${orders.attribution} ->> ${sql.raw(`'${name}'`)}`;
    return this.tx
      .select({
        source: part('source'),
        medium: part('medium'),
        campaign: part('campaign'),
        orders: count,
        sales: revenue,
      })
      .from(orders)
      .where(this.#sales(range, timeZone))
      .groupBy(sql`1`, sql`2`, sql`3`)
      .orderBy(desc(revenue), sql`1`, sql`2`, sql`3`)
      .limit(limit);
  }

  async byCustomerType(
    range: DayRange,
    timeZone: string,
  ): ReturnType<OrderReports['byCustomerType']> {
    const isReturning = sql<boolean>`exists (
      select from ${orders} earlier
       where earlier.store_id = ${orders.storeId} and earlier.customer_id = ${orders.customerId}
         and (earlier.placed_at, earlier.id) < (${orders.placedAt}, ${orders.id})
         and earlier.status <> 'cancelled' and not earlier.is_test)`;
    const key = sql<string>`case when ${isReturning} then 'returning' else 'new' end`;
    return this.tx
      .select({
        key,
        customers: sql<number>`count(distinct ${orders.customerId})`.mapWith(Number),
        orders: count,
        sales: revenue,
      })
      .from(orders)
      .where(this.#sales(range, timeZone))
      .groupBy(sql`1`)
      .orderBy(sql`1`);
  }

  #ofOrder(): SQL | undefined {
    return and(eq(orders.storeId, orderLines.storeId), eq(orders.id, orderLines.orderId));
  }

  #byKey(key: SQL<string>, range: DayRange, timeZone: string) {
    return this.tx
      .select({ key, orders: count, sales: revenue })
      .from(orders)
      .where(this.#sales(range, timeZone))
      .groupBy(sql`1`)
      .orderBy(desc(revenue), sql`1`);
  }
}

export function orderReportsOf(units: Pick<UnitOfWork, 'scope'>): () => OrderReports {
  return () => new PostgresOrderReports(units.scope);
}
