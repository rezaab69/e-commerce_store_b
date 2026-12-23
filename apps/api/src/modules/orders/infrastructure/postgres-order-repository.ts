// `tenant.orders` and its lines (data model §6), in the open unit of work of a store. An order is
// written once, whole; its lines, taxes and discounts never change afterwards, and its timeline only
// grows.
import type { Uuid } from '@sb/core';
import {
  orderDiscountLines,
  orderEvents,
  orderLines,
  orders,
  orderShippingLines,
  orderTaxLines,
} from '@sb/db';
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, ne, or, type SQL, sql } from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { OrderTotals } from '../../customers/index.ts';
import type {
  ListedOrder,
  OrderActor,
  OrderAddress,
  OrderEventData,
  OrderEventRecord,
  OrderListQuery,
  OrderRecord,
  OrderRepository,
  OrderSummary,
  TimelineEntry,
  TimePosition,
  WholeOrder,
} from '../application/ports.ts';

/** Where orders come from; there is only the storefront until P7. */
const CHANNEL = 'storefront';

const COMPARE = { gte, gt, lte, lt } as const;

/** A `LIKE` pattern that finds `text` anywhere: `%`, `_` and `\` in it match themselves. */
function containing(text: string): string {
  return `%${text.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;
}

const nameOn = (address: typeof orders.shippingAddress | typeof orders.billingAddress): SQL =>
  sql`${address}->>'firstName' || ' ' || (${address}->>'lastName')`;

class PostgresOrderRepository extends TenantRepository implements OrderRepository {
  async findByCart(cartId: Uuid): Promise<OrderSummary | null> {
    const [row] = await this.tx
      .select({ id: orders.id, name: orders.name, statusTokenHash: orders.statusTokenHash })
      .from(orders)
      .where(and(this.ofStore(orders.storeId), eq(orders.cartId, cartId)));
    // Verified boundary: identifiers are the UUIDs the database holds.
    return row === undefined ? null : { ...row, id: row.id as Uuid };
  }

  async findByToken(statusTokenHash: string): Promise<WholeOrder | null> {
    const [row] = await this.tx
      .select()
      .from(orders)
      .where(and(this.ofStore(orders.storeId), eq(orders.statusTokenHash, statusTokenHash)));
    return row === undefined ? null : this.#whole(row);
  }

  async find(id: Uuid, { lock }: { readonly lock: boolean }): Promise<WholeOrder | null> {
    const query = this.tx.select().from(orders).where(this.#is(id));
    const [row] = lock ? await query.for('update') : await query;
    return row === undefined ? null : this.#whole(row);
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
    const units = await this.#unitsOf(rows.map(({ id }) => id));
    return rows.map((row) => ({ ...orderOf(row), itemCount: units.get(row.id) ?? 0 }));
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
        tags: [...order.tags],
        version: order.version,
        updatedAt: order.updatedAt,
      })
      .where(this.#is(order.id));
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

  /** The units over all lines of each order. */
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
        unitPrice: line.unitPriceAmount,
        subtotal: line.subtotalAmount,
        discount: line.discountAmount,
        tax: line.taxAmount,
        total: line.totalAmount,
      })),
      shipping:
        shipping === undefined
          ? null
          : {
              id: shipping.id as Uuid,
              title: shipping.title,
              code: shipping.code,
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
    version: row.version,
    updatedAt: row.updatedAt,
  };
}

export function orderRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => OrderRepository {
  return () => new PostgresOrderRepository(units.scope);
}
