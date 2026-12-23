// `tenant.orders` and its lines (data model §6), in the open unit of work of a store. An order is
// written once, whole; its lines, taxes, discounts and timeline never change afterwards.
import type { Uuid } from '@sb/core';
import {
  orderDiscountLines,
  orderEvents,
  orderLines,
  orders,
  orderShippingLines,
  orderTaxLines,
} from '@sb/db';
import { and, asc, eq } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  OrderAddress,
  OrderEventRecord,
  OrderRecord,
  OrderRepository,
  OrderSummary,
  WholeOrder,
} from '../application/ports.ts';

/** Where orders come from; there is only the storefront until P7. */
const CHANNEL = 'storefront';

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
    if (row === undefined) return null;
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
      refundedAmount: 0,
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
      version: 1,
      updatedAt: order.placedAt,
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
  };
}

export function orderRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => OrderRepository {
  return () => new PostgresOrderRepository(units.scope);
}
