// `tenant.orders` and its lines (data model §6), in the open unit of work of a store. An order is
// written once, whole; of its lines, taxes and discounts only the units sent and refunded change
// afterwards, and its timeline, fulfillments and refunds only grow.
import type { Uuid } from '@sb/core';
import {
  fulfillmentLines,
  fulfillments,
  orderDiscountLines,
  orderEvents,
  orderLines,
  orders,
  orderShippingLines,
  orderTaxLines,
  refundLines,
  refunds,
} from '@sb/db';
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, ne, or, type SQL, sql } from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { containing } from '../../../runtime/database/like.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { OrderTotals } from '../../customers/index.ts';
import type {
  FulfillmentRecord,
  ListedOrder,
  OrderActor,
  OrderAddress,
  OrderDelivery,
  OrderEventData,
  OrderEventRecord,
  OrderEventType,
  OrderLineRecord,
  OrderListQuery,
  OrderRecord,
  OrderRepository,
  OrderSummary,
  RefundRecord,
  TimelineEntry,
  TimePosition,
  WholeOrder,
} from '../application/ports.ts';

/** Where orders come from; there is only the storefront until P7. */
const CHANNEL = 'storefront';

const COMPARE = { gte, gt, lte, lt } as const;

const nameOn = (address: typeof orders.shippingAddress | typeof orders.billingAddress): SQL =>
  sql`${address}->>'firstName' || ' ' || (${address}->>'lastName')`;

const READS_MAX = 5;

class PostgresOrderRepository extends TenantRepository implements OrderRepository {
  async findByCart(cartId: Uuid): Promise<OrderSummary | null> {
    const [row] = await this.tx
      .select({ id: orders.id, name: orders.name, statusTokenHash: orders.statusTokenHash })
      .from(orders)
      .where(and(this.ofStore(orders.storeId), eq(orders.cartId, cartId)));
    // Verified boundary: identifiers are the UUIDs the database holds.
    return row === undefined ? null : { ...row, id: row.id as Uuid };
  }

  findByToken(statusTokenHash: string): Promise<WholeOrder | null> {
    return this.#consistent(
      and(this.ofStore(orders.storeId), eq(orders.statusTokenHash, statusTokenHash)),
    );
  }

  async find(id: Uuid, { lock }: { readonly lock: boolean }): Promise<WholeOrder | null> {
    if (!lock) return this.#consistent(this.#is(id));
    const [row] = await this.tx.select().from(orders).where(this.#is(id)).for('update');
    return row === undefined ? null : this.#whole(row);
  }

  /**
   * An order as it was at one moment, without locking it. Its parts are read one after the other,
   * and a change may commit in between; every change makes a new version, so the order is read
   * again until its version is the same after as before.
   */
  async #consistent(which: SQL | undefined): Promise<WholeOrder | null> {
    for (let reads = 1; ; reads += 1) {
      const [row] = await this.tx.select().from(orders).where(which);
      if (row === undefined) return null;
      const whole = await this.#whole(row);
      const [now] = await this.tx.select({ version: orders.version }).from(orders).where(which);
      // Nobody changes an order this often: the bound only keeps a defect from reading for ever.
      if (now?.version === row.version || reads === READS_MAX) return whole;
    }
  }

  async list(query: OrderListQuery): Promise<readonly ListedOrder[]> {
    const sort = [orders.placedAt, orders.id];
    const pattern = query.search === undefined ? null : containing(query.search);
    const { placedAt = {}, tag } = query;
    const rows = await this.tx
      .select()
      .from(orders)
      .where(
        and(
          this.ofStore(orders.storeId),
          keysetAfter(
            sort,
            query.direction,
            query.after === null ? null : [query.after.at, query.after.id],
          ),
          pattern === null
            ? undefined
            : or(
                sql`${orders.name} ilike ${pattern}`,
                sql`${orders.email}::text ilike ${pattern}`,
                sql`${nameOn(orders.shippingAddress)} ilike ${pattern}`,
                sql`${nameOn(orders.billingAddress)} ilike ${pattern}`,
              ),
          query.status === undefined ? undefined : eq(orders.status, query.status),
          query.financialStatus === undefined
            ? undefined
            : eq(orders.financialStatus, query.financialStatus),
          query.fulfillmentStatus === undefined
            ? undefined
            : eq(orders.fulfillmentStatus, query.fulfillmentStatus),
          query.customerId === undefined ? undefined : eq(orders.customerId, query.customerId),
          tag === undefined
            ? undefined
            : sql`exists (select 1 from unnest(${orders.tags}) as t(tag) where lower(t.tag) = lower(${tag}))`,
          ...(['gte', 'gt', 'lte', 'lt'] as const).map((bound) => {
            const at = placedAt[bound];
            return at === undefined ? undefined : COMPARE[bound](orders.placedAt, at);
          }),
        ),
      )
      .orderBy(...keysetOrder(sort, query.direction))
      .limit(query.limit);
    const ids = rows.map(({ id }) => id);
    const units = await this.#unitsOf(ids);
    const methods = await this.#methodsOf(ids);
    return rows.map((row) => ({
      ...orderOf(row),
      itemCount: units.get(row.id) ?? 0,
      deliveryMethod: methods.get(row.id) ?? null,
    }));
  }

  async update(order: OrderRecord): Promise<void> {
    await this.tx
      .update(orders)
      .set({
        status: order.status,
        financialStatus: order.financialStatus,
        fulfillmentStatus: order.fulfillmentStatus,
        cancelledAt: order.cancelledAt,
        cancelReason: order.cancelReason,
        paymentAction: order.paymentAction,
        refundedAmount: order.refunded,
        tags: [...order.tags],
        version: order.version,
        updatedAt: order.updatedAt,
      })
      .where(this.#is(order.id));
  }

  async saveUnits(lines: readonly OrderLineRecord[]): Promise<void> {
    for (const line of lines) {
      await this.tx
        .update(orderLines)
        .set({
          fulfilledQuantity: line.fulfilled,
          refundedQuantity: line.refunded,
          removedQuantity: line.removed,
        })
        .where(and(this.ofStore(orderLines.storeId), eq(orderLines.id, line.id)));
    }
  }

  async addFulfillment(orderId: Uuid, { lines, ...fulfillment }: FulfillmentRecord): Promise<void> {
    const { storeId } = this;
    await this.tx.insert(fulfillments).values({ ...fulfillment, storeId, orderId });
    await this.tx.insert(fulfillmentLines).values(
      lines.map(({ lineId, quantity }) => ({
        storeId,
        fulfillmentId: fulfillment.id,
        orderLineId: lineId,
        quantity,
      })),
    );
  }

  async saveTracking({
    id,
    trackingCompany,
    trackingNumber,
    trackingUrl,
    updatedAt,
  }: FulfillmentRecord): Promise<void> {
    await this.tx
      .update(fulfillments)
      .set({ trackingCompany, trackingNumber, trackingUrl, updatedAt })
      .where(and(this.ofStore(fulfillments.storeId), eq(fulfillments.id, id)));
  }

  async addRefund(orderId: Uuid, { lines, ...refund }: RefundRecord): Promise<void> {
    const { storeId } = this;
    await this.tx.insert(refunds).values({ ...refund, storeId, orderId });
    if (lines.length === 0) return;
    await this.tx.insert(refundLines).values(
      lines.map(({ lineId, ...line }) => ({
        ...line,
        storeId,
        refundId: refund.id,
        orderLineId: lineId,
      })),
    );
  }

  async settleRefund({
    id,
    status,
    errorCode,
    transactionId,
    settledAt,
  }: RefundRecord): Promise<void> {
    await this.tx
      .update(refunds)
      .set({ status, errorCode, transactionId, settledAt })
      .where(and(this.ofStore(refunds.storeId), eq(refunds.id, id), eq(refunds.status, 'pending')));
  }

  async addEvent(orderId: Uuid, entry: TimelineEntry): Promise<void> {
    const { actor, ...row } = entry;
    await this.tx.insert(orderEvents).values({
      ...row,
      storeId: this.storeId,
      orderId,
      actorType: actor.type,
      actorId: actor.id,
    });
  }

  async timeline(
    orderId: Uuid,
    after: TimePosition | null,
    limit: number,
  ): Promise<readonly TimelineEntry[]> {
    const sort = [orderEvents.createdAt, orderEvents.id];
    const rows = await this.tx
      .select()
      .from(orderEvents)
      .where(
        and(
          this.ofStore(orderEvents.storeId),
          eq(orderEvents.orderId, orderId),
          keysetAfter(sort, 'desc', after === null ? null : [after.at, after.id]),
        ),
      )
      .orderBy(...keysetOrder(sort, 'desc'))
      .limit(limit);
    // Verified boundary: only this module writes the timeline.
    return rows.map((row) => ({
      id: row.id as Uuid,
      type: row.type as TimelineEntry['type'],
      message: row.message,
      data: row.data as OrderEventData,
      actor: { type: row.actorType, id: row.actorId } as OrderActor,
      createdAt: row.createdAt,
    }));
  }

  async totalsOf(customerId: Uuid): Promise<OrderTotals> {
    const real = and(
      this.ofStore(orders.storeId),
      eq(orders.customerId, customerId),
      eq(orders.isTest, false),
    );
    const [last] = await this.tx
      .select({ placedAt: orders.placedAt })
      .from(orders)
      .where(and(real, ne(orders.status, 'cancelled')))
      .orderBy(desc(orders.placedAt))
      .limit(1);
    const [sums] = await this.tx
      .select({
        ordersCount: sql<number>`count(*) filter (where ${orders.status} <> 'cancelled')::int`,
        // Within what a number holds exactly, as every amount of the platform.
        totalSpentAmount: sql<string>`coalesce(sum(${orders.totalAmount} - ${orders.refundedAmount})
          filter (where ${orders.financialStatus} in ('paid', 'partially_refunded', 'refunded')), 0)`,
      })
      .from(orders)
      .where(real);
    return {
      ordersCount: sums?.ordersCount ?? 0,
      totalSpentAmount: Number(sums?.totalSpentAmount ?? 0),
      lastOrderAt: last?.placedAt ?? null,
    };
  }

  async held(after: TimePosition | null, limit: number): Promise<readonly OrderRecord[]> {
    const sort = [orders.placedAt, orders.id];
    const rows = await this.tx
      .select()
      .from(orders)
      .where(
        and(
          this.ofStore(orders.storeId),
          eq(orders.financialStatus, 'authorized'),
          keysetAfter(sort, 'asc', after === null ? null : [after.at, after.id]),
        ),
      )
      .orderBy(...keysetOrder(sort, 'asc'))
      .limit(limit);
    return rows.map(orderOf);
  }

  async hasEvent(orderId: Uuid, type: OrderEventType): Promise<boolean> {
    const [found] = await this.tx
      .select({ id: orderEvents.id })
      .from(orderEvents)
      .where(
        and(
          this.ofStore(orderEvents.storeId),
          eq(orderEvents.orderId, orderId),
          eq(orderEvents.type, type),
        ),
      )
      .limit(1);
    return found !== undefined;
  }

  /** The units over all lines of each order. */
  /** How each order reaches its shopper; none for an order without anything to deliver. */
  async #methodsOf(
    orderIds: readonly string[],
  ): Promise<ReadonlyMap<string, OrderDelivery['method']>> {
    if (orderIds.length === 0) return new Map();
    const { orderId, method, storeId } = orderShippingLines;
    const rows = await this.tx
      .select({ orderId, method })
      .from(orderShippingLines)
      .where(and(this.ofStore(storeId), inArray(orderId, [...orderIds])));
    return new Map(rows.map((row) => [row.orderId, row.method]));
  }

  async #unitsOf(orderIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    if (orderIds.length === 0) return new Map();
    const rows = await this.tx
      .select({
        orderId: orderLines.orderId,
        units: sql<number>`sum(${orderLines.quantity})::int`,
      })
      .from(orderLines)
      .where(and(this.ofStore(orderLines.storeId), inArray(orderLines.orderId, [...orderIds])))
      .groupBy(orderLines.orderId);
    return new Map(rows.map(({ orderId, units }) => [orderId, units]));
  }

  #is(id: Uuid): SQL | undefined {
    return and(this.ofStore(orders.storeId), eq(orders.id, id));
  }

  async #whole(row: typeof orders.$inferSelect): Promise<WholeOrder> {
    const lines = await this.tx
      .select()
      .from(orderLines)
      .where(and(this.ofStore(orderLines.storeId), eq(orderLines.orderId, row.id)))
      .orderBy(asc(orderLines.position));
    const [shipping] = await this.tx
      .select()
      .from(orderShippingLines)
      .where(and(this.ofStore(orderShippingLines.storeId), eq(orderShippingLines.orderId, row.id)));
    const taxes = await this.tx
      .select()
      .from(orderTaxLines)
      .where(and(this.ofStore(orderTaxLines.storeId), eq(orderTaxLines.orderId, row.id)))
      .orderBy(asc(orderTaxLines.id));
    const discounts = await this.tx
      .select()
      .from(orderDiscountLines)
      .where(and(this.ofStore(orderDiscountLines.storeId), eq(orderDiscountLines.orderId, row.id)))
      .orderBy(asc(orderDiscountLines.id));
    // Verified boundary: identifiers are UUIDs, and only this module writes the documents.
    return {
      order: orderOf(row),
      fulfillments: await this.#fulfillmentsOf(row.id),
      refunds: await this.#refundsOf(row.id),
      lines: lines.map((line) => ({
        id: line.id as Uuid,
        variantId: line.variantId as Uuid,
        productId: line.productId as Uuid,
        position: line.position,
        title: line.title,
        variantTitle: line.variantTitle,
        sku: line.sku,
        imageId: line.imageId as Uuid | null,
        quantity: line.quantity,
        properties: line.properties as OrderRecord['attributes'],
        taxable: line.isTaxable,
        requiresShipping: line.requiresShipping,
        weightGrams: line.weightGrams,
        isCustom: line.isCustom,
        unitPrice: line.unitPriceAmount,
        subtotal: line.subtotalAmount,
        discount: line.discountAmount,
        tax: line.taxAmount,
        total: line.totalAmount,
        fulfilled: line.fulfilledQuantity,
        refunded: line.refundedQuantity,
        removed: line.removedQuantity,
      })),
      shipping:
        shipping === undefined
          ? null
          : {
              id: shipping.id as Uuid,
              title: shipping.title,
              code: shipping.code,
              method: shipping.method,
              instructions: shipping.instructions,
              amount: shipping.amount,
              discount: shipping.discountAmount,
              tax: shipping.taxAmount,
            },
      taxes: taxes.map((tax) => ({
        id: tax.id as Uuid,
        lineId: tax.orderLineId as Uuid | null,
        shippingLineId: tax.orderShippingLineId as Uuid | null,
        title: tax.title,
        rate: tax.rate,
        amount: tax.amount,
        countryCode: tax.countryCode,
        regionCode: tax.regionCode,
      })),
      discounts: discounts.map((discount) => ({
        id: discount.id as Uuid,
        discountId: discount.discountId as Uuid | null,
        code: discount.code,
        title: discount.title,
        kind: discount.kind,
        target: discount.target,
        amount: discount.amount,
      })),
    };
  }

  async #fulfillmentsOf(orderId: string): Promise<readonly FulfillmentRecord[]> {
    const rows = await this.tx
      .select()
      .from(fulfillments)
      .where(and(this.ofStore(fulfillments.storeId), eq(fulfillments.orderId, orderId)))
      .orderBy(asc(fulfillments.shippedAt), asc(fulfillments.id));
    if (rows.length === 0) return [];
    const ids = rows.map(({ id }) => id);
    const lines = await this.tx
      .select()
      .from(fulfillmentLines)
      .where(
        and(this.ofStore(fulfillmentLines.storeId), inArray(fulfillmentLines.fulfillmentId, ids)),
      )
      .orderBy(asc(fulfillmentLines.id));
    const byFulfillment = Map.groupBy(lines, ({ fulfillmentId }) => fulfillmentId);
    return rows.map((row) => ({
      id: row.id as Uuid,
      status: row.status,
      trackingCompany: row.trackingCompany,
      trackingNumber: row.trackingNumber,
      trackingUrl: row.trackingUrl,
      shippedAt: row.shippedAt,
      updatedAt: row.updatedAt,
      lines: (byFulfillment.get(row.id) ?? []).map(({ orderLineId, quantity }) => ({
        lineId: orderLineId as Uuid,
        quantity,
      })),
    }));
  }

  async #refundsOf(orderId: string): Promise<readonly RefundRecord[]> {
    const rows = await this.tx
      .select()
      .from(refunds)
      .where(and(this.ofStore(refunds.storeId), eq(refunds.orderId, orderId)))
      .orderBy(asc(refunds.createdAt), asc(refunds.id));
    if (rows.length === 0) return [];
    const ids = rows.map(({ id }) => id);
    const lines = await this.tx
      .select()
      .from(refundLines)
      .where(and(this.ofStore(refundLines.storeId), inArray(refundLines.refundId, ids)))
      .orderBy(asc(refundLines.id));
    const byRefund = Map.groupBy(lines, ({ refundId }) => refundId);
    // Verified boundary: only this module writes refunds, with the reasons it knows.
    return rows.map((row) => ({
      id: row.id as Uuid,
      status: row.status,
      method: row.method,
      amount: row.amount,
      shippingAmount: row.shippingAmount,
      reason: row.reason as RefundRecord['reason'],
      note: row.note,
      errorCode: row.errorCode,
      transactionId: row.transactionId as Uuid | null,
      createdBy: row.createdBy as Uuid | null,
      createdAt: row.createdAt,
      settledAt: row.settledAt,
      lines: (byRefund.get(row.id) ?? []).map((line) => ({
        lineId: line.orderLineId as Uuid,
        quantity: line.quantity,
        amount: line.amount,
        restock: line.restock,
      })),
    }));
  }

  async insert(whole: WholeOrder, events: readonly OrderEventRecord[]): Promise<void> {
    const { order, lines, shipping, taxes, discounts } = whole;
    const { storeId } = this;
    const orderId = order.id;
    await this.tx.insert(orders).values({
      id: orderId,
      storeId,
      number: order.number,
      name: order.name,
      cartId: order.cartId,
      customerId: order.customerId,
      email: order.email,
      phone: order.phone,
      currencyCode: order.currencyCode,
      subtotalAmount: order.amounts.subtotal,
      discountTotalAmount: order.amounts.discountTotal,
      shippingTotalAmount: order.amounts.shippingTotal,
      taxTotalAmount: order.amounts.taxTotal,
      totalAmount: order.amounts.total,
      refundedAmount: order.refunded,
      taxesIncluded: order.taxesIncluded,
      financialStatus: order.financialStatus,
      fulfillmentStatus: order.fulfillmentStatus,
      status: order.status,
      shippingAddress: order.shippingAddress,
      billingAddress: order.billingAddress,
      note: order.note,
      attributes: order.attributes,
      attribution: order.attribution,
      channel: CHANNEL,
      isTest: order.test,
      locale: order.locale,
      calculationVersion: order.calculationVersion,
      paymentProvider: order.payment?.provider ?? null,
      paymentMethodName: order.payment?.name ?? null,
      paymentInstructions: order.payment?.instructions ?? '',
      statusTokenHash: order.statusTokenHash,
      placedAt: order.placedAt,
      tags: [...order.tags],
      version: order.version,
      updatedAt: order.updatedAt,
    });
    await this.tx.insert(orderLines).values(
      lines.map((line) => ({
        id: line.id,
        storeId,
        orderId,
        variantId: line.variantId,
        productId: line.productId,
        position: line.position,
        title: line.title,
        variantTitle: line.variantTitle,
        sku: line.sku,
        imageId: line.imageId,
        quantity: line.quantity,
        unitPriceAmount: line.unitPrice,
        subtotalAmount: line.subtotal,
        discountAmount: line.discount,
        taxAmount: line.tax,
        totalAmount: line.total,
        isCustom: line.isCustom,
        isTaxable: line.taxable,
        requiresShipping: line.requiresShipping,
        weightGrams: line.weightGrams,
        properties: line.properties,
        fulfilledQuantity: 0,
        refundedQuantity: 0,
      })),
    );
    if (shipping !== null) {
      await this.tx.insert(orderShippingLines).values({
        id: shipping.id,
        storeId,
        orderId,
        title: shipping.title,
        code: shipping.code,
        method: shipping.method,
        instructions: shipping.instructions,
        amount: shipping.amount,
        discountAmount: shipping.discount,
        taxAmount: shipping.tax,
      });
    }
    if (taxes.length > 0) {
      await this.tx.insert(orderTaxLines).values(
        taxes.map((tax) => ({
          id: tax.id,
          storeId,
          orderId,
          orderLineId: tax.lineId,
          orderShippingLineId: tax.shippingLineId,
          title: tax.title,
          rate: tax.rate,
          amount: tax.amount,
          countryCode: tax.countryCode,
          regionCode: tax.regionCode,
        })),
      );
    }
    if (discounts.length > 0) {
      await this.tx
        .insert(orderDiscountLines)
        .values(discounts.map((discount) => ({ ...discount, storeId, orderId })));
    }
    await this.tx.insert(orderEvents).values(
      events.map(({ id, type, data }) => ({
        id,
        storeId,
        orderId,
        type,
        data,
        actorType: 'system' as const,
        createdAt: order.placedAt,
      })),
    );
  }
}

function orderOf(row: typeof orders.$inferSelect): OrderRecord {
  return {
    id: row.id as Uuid,
    number: row.number,
    name: row.name,
    statusTokenHash: row.statusTokenHash,
    cartId: row.cartId as Uuid,
    customerId: row.customerId as Uuid | null,
    email: row.email,
    phone: row.phone,
    currencyCode: row.currencyCode,
    amounts: {
      subtotal: row.subtotalAmount,
      discountTotal: row.discountTotalAmount,
      shippingTotal: row.shippingTotalAmount,
      taxTotal: row.taxTotalAmount,
      total: row.totalAmount,
    },
    taxesIncluded: row.taxesIncluded,
    financialStatus: row.financialStatus,
    fulfillmentStatus: row.fulfillmentStatus,
    status: row.status,
    shippingAddress: row.shippingAddress as OrderAddress | null,
    billingAddress: row.billingAddress as OrderAddress | null,
    note: row.note,
    attributes: row.attributes as OrderRecord['attributes'],
    attribution: row.attribution as OrderRecord['attribution'],
    test: row.isTest,
    locale: row.locale,
    calculationVersion: row.calculationVersion,
    payment:
      row.paymentProvider === null
        ? null
        : {
            provider: row.paymentProvider,
            name: row.paymentMethodName ?? '',
            instructions: row.paymentInstructions,
          },
    placedAt: row.placedAt,
    refunded: row.refundedAmount,
    tags: row.tags,
    cancelledAt: row.cancelledAt,
    cancelReason: row.cancelReason as OrderRecord['cancelReason'],
    paymentAction: row.paymentAction,
    version: row.version,
    updatedAt: row.updatedAt,
  };
}

export function orderRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => OrderRepository {
  return () => new PostgresOrderRepository(units.scope);
}
