// What orders hold of a person (P7.6.1). An order stays for the store's accounts: what was sold, its
// amounts, payments and taxes, the last with their country and region. Who bought it, where it went
// and whatever was written about it goes.
import type { Uuid } from '@sb/core';
import { fulfillments, orderLines, orders, refunds } from '@sb/db';
import { and, asc, eq, inArray, notInArray, or, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { DataSubject, PersonalDataHolder } from '../../customers/index.ts';

/** Stands where the visit was: the sources of sales stay in the reports. */
const NO_VISIT = '00000000-0000-0000-0000-000000000000';

class Orders extends TenantRepository {
  async ofPerson({ customerId, email }: Omit<DataSubject, 'orderIds'>): Promise<readonly Uuid[]> {
    const rows = await this.tx
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          this.ofStore(orders.storeId),
          or(eq(orders.customerId, customerId), eq(orders.email, email)),
        ),
      )
      .orderBy(asc(orders.placedAt), asc(orders.id));
    // Verified boundary: identifiers are the UUIDs the database holds.
    return rows.map(({ id }) => id as Uuid);
  }

  async read({ orderIds }: DataSubject): Promise<readonly Record<string, unknown>[]> {
    const rows = await this.tx
      .select({
        id: orders.id,
        name: orders.name,
        placedAt: orders.placedAt,
        email: orders.email,
        phone: orders.phone,
        shippingAddress: orders.shippingAddress,
        billingAddress: orders.billingAddress,
        note: orders.note,
        attributes: orders.attributes,
        currency: orders.currencyCode,
        total: orders.totalAmount,
        refunded: orders.refundedAmount,
        payment: orders.paymentMethodName,
        attribution: orders.attribution,
      })
      .from(orders)
      .where(and(this.ofStore(orders.storeId), inArray(orders.id, [...orderIds])))
      .orderBy(asc(orders.placedAt), asc(orders.id));
    const lines = await this.tx
      .select({
        orderId: orderLines.orderId,
        product: orderLines.title,
        variant: orderLines.variantTitle,
        quantity: orderLines.quantity,
        properties: orderLines.properties,
      })
      .from(orderLines)
      .where(and(this.ofStore(orderLines.storeId), inArray(orderLines.orderId, [...orderIds])))
      .orderBy(asc(orderLines.id));
    const shipments = await this.tx
      .select({
        orderId: fulfillments.orderId,
        carrier: fulfillments.trackingCompany,
        trackingNumber: fulfillments.trackingNumber,
        sentAt: fulfillments.shippedAt,
      })
      .from(fulfillments)
      .where(and(this.ofStore(fulfillments.storeId), inArray(fulfillments.orderId, [...orderIds])))
      .orderBy(asc(fulfillments.id));
    return rows.map(({ id, ...order }) => ({
      ...order,
      lines: lines.flatMap(({ orderId, ...line }) => (orderId === id ? [line] : [])),
      shipments: shipments.flatMap(({ orderId, ...shipment }) =>
        orderId === id ? [shipment] : [],
      ),
    }));
  }

  /** Whether one of them still has to be paid, sent or paid back: that needs the person. */
  async isOpen({ orderIds }: DataSubject): Promise<boolean> {
    // Locked, so that none of them is changed until the erasure is over.
    await this.tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(this.ofStore(orders.storeId), inArray(orders.id, [...orderIds])))
      .orderBy(asc(orders.id))
      .for('update');
    const [row] = await this.tx
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          this.ofStore(orders.storeId),
          inArray(orders.id, [...orderIds]),
          or(
            and(
              eq(orders.status, 'open'),
              or(
                inArray(orders.financialStatus, ['pending', 'authorized']),
                and(
                  notInArray(orders.fulfillmentStatus, ['fulfilled', 'not_required']),
                  notInArray(orders.financialStatus, ['refunded', 'voided']),
                ),
              ),
            ),
            sql`exists (select 1 from ${refunds} where ${refunds.storeId} = ${orders.storeId}
              and ${refunds.orderId} = ${orders.id} and ${refunds.status} = 'pending')`,
          ),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async erase({ orderIds }: DataSubject): Promise<void> {
    const ids = [...orderIds];
    await this.tx
      .update(orders)
      .set({
        email: '',
        phone: '',
        shippingAddress: null,
        billingAddress: null,
        note: '',
        attributes: [],
        attribution: sql`${orders.attribution} || ${JSON.stringify({ sessionId: NO_VISIT })}::jsonb`,
      })
      .where(and(this.ofStore(orders.storeId), inArray(orders.id, ids)));
    await this.tx
      .update(orderLines)
      .set({ properties: [] })
      .where(and(this.ofStore(orderLines.storeId), inArray(orderLines.orderId, ids)));
    await this.tx
      .update(fulfillments)
      .set({ trackingNumber: '', trackingUrl: '' })
      .where(and(this.ofStore(fulfillments.storeId), inArray(fulfillments.orderId, ids)));
    // The timeline and the refunds are append-only: this can empty them and nothing else.
    await this.tx.execute(sql`select tenant.erase_order_texts(${sql.param(ids)}::uuid[])`);
  }
}

/** The orders of a person, as the other holders of personal data are told them. */
export const ordersOfPerson =
  (units: UnitOfWork) =>
  (subject: Omit<DataSubject, 'orderIds'>): Promise<readonly Uuid[]> =>
    new Orders(units.scope).ofPerson(subject);

export function orderPersonalData(units: UnitOfWork): PersonalDataHolder {
  return {
    read: (subject) => new Orders(units.scope).read(subject),
    erase: (subject) => new Orders(units.scope).erase(subject),
    obstacle: async (subject) =>
      (await new Orders(units.scope).isOpen(subject)) ? 'open_orders' : null,
  };
}
