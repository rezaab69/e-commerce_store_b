// What other modules ask about orders without needing one whole (P6-WP3), in the open unit of work of
// a store: which orders carts became, whether a customer has ordered since, and which were sent when.
import type { Uuid } from '@sb/core';
import { fulfillments, orders } from '@sb/db';
import { and, asc, eq, gte, inArray, max, ne, sql } from 'drizzle-orm';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { Attribution } from '../application/ports.ts';

interface OrderOfCart {
  readonly id: Uuid;
  readonly name: string;
  readonly total: { readonly amount: number; readonly currency: string };
}

interface PlacedFrom {
  readonly cartId: Uuid;
  /** Null when nobody could tell where the shopper came from. */
  readonly attribution: Attribution | null;
  readonly test: boolean;
  readonly placedAt: Date;
}

class Lookups extends TenantRepository {
  async ofCarts(cartIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, OrderOfCart>> {
    const rows = await this.tx
      .select({
        cartId: orders.cartId,
        id: orders.id,
        name: orders.name,
        amount: orders.totalAmount,
        currency: orders.currencyCode,
      })
      .from(orders)
      .where(and(this.ofStore(orders.storeId), inArray(orders.cartId, [...cartIds])));
    // Verified boundary: identifiers are the UUIDs the database holds.
    return new Map(
      rows.map(({ cartId, id, name, amount, currency }) => [
        cartId as Uuid,
        { id: id as Uuid, name, total: { amount, currency } },
      ]),
    );
  }

  async placed(orderId: Uuid): Promise<PlacedFrom | null> {
    const [row] = await this.tx
      .select({
        cartId: orders.cartId,
        attribution: orders.attribution,
        test: orders.isTest,
        placedAt: orders.placedAt,
      })
      .from(orders)
      .where(and(this.ofStore(orders.storeId), eq(orders.id, orderId)));
    // Verified boundary: only this module writes the attribution, as the cart had it.
    return row === undefined
      ? null
      : {
          ...row,
          cartId: row.cartId as Uuid,
          attribution: row.attribution as PlacedFrom['attribution'],
        };
  }

  async names(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    const rows = await this.tx
      .select({ id: orders.id, name: orders.name })
      .from(orders)
      .where(and(this.ofStore(orders.storeId), inArray(orders.id, [...ids])));
    return new Map(rows.map(({ id, name }) => [id as Uuid, name]));
  }

  async sentBetween(from: SentPosition, to: Date, limit: number): Promise<readonly SentPosition[]> {
    const lastShipment = max(fulfillments.shippedAt);
    const rows = await this.tx
      .select({ id: orders.id, at: lastShipment })
      .from(orders)
      .innerJoin(
        fulfillments,
        and(eq(fulfillments.storeId, orders.storeId), eq(fulfillments.orderId, orders.id)),
      )
      .where(
        and(
          this.ofStore(orders.storeId),
          eq(orders.fulfillmentStatus, 'fulfilled'),
          ne(orders.status, 'cancelled'),
          eq(orders.isTest, false),
          // An order sent in the span has a shipment in it, or it is not among these.
          gte(fulfillments.shippedAt, from.at),
        ),
      )
      .groupBy(orders.id)
      .having(
        sql`(${lastShipment}, ${orders.id}) > (${from.at}, ${from.id}) and ${lastShipment} <= ${to}`,
      )
      .orderBy(asc(lastShipment), asc(orders.id))
      .limit(limit);
    return rows.flatMap(({ id, at }) => (at === null ? [] : [{ id: id as Uuid, at }]));
  }

  async hasOrderedSince(customerId: Uuid, since: Date): Promise<boolean> {
    const [row] = await this.tx
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          this.ofStore(orders.storeId),
          eq(orders.customerId, customerId),
          gte(orders.placedAt, since),
          ne(orders.status, 'cancelled'),
        ),
      )
      .limit(1);
    return row !== undefined;
  }
}

interface SentPosition {
  readonly at: Date;
  readonly id: Uuid;
}

export class OrderLookups {
  readonly #units: Pick<UnitOfWork, 'scope'>;

  constructor(units: Pick<UnitOfWork, 'scope'>) {
    this.#units = units;
  }

  /** The orders that were made of the carts; those without one are absent. */
  async ofCarts(cartIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, OrderOfCart>> {
    return cartIds.length === 0 ? new Map() : new Lookups(this.#units.scope).ofCarts(cartIds);
  }

  /** Which cart an order was, and what brought its shopper. */
  placed(orderId: Uuid): Promise<PlacedFrom | null> {
    return new Lookups(this.#units.scope).placed(orderId);
  }

  /** The names, such as `#1001`, of the orders there are. */
  async names(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    return ids.length === 0 ? new Map() : new Lookups(this.#units.scope).names(ids);
  }

  /** Orders sent whole whose last shipment left after `from` and until `to`, in that order. */
  sentBetween(from: SentPosition, to: Date, limit: number): Promise<readonly SentPosition[]> {
    return new Lookups(this.#units.scope).sentBetween(from, to, limit);
  }

  hasOrderedSince(customerId: Uuid, since: Date): Promise<boolean> {
    return new Lookups(this.#units.scope).hasOrderedSince(customerId, since);
  }
}
