// What the orders use cases need, and the shapes of an order (data model §6; commerce flows §4.1).
import type { Clock, IdGenerator, Money, Uuid } from '@sb/core';
import type { PostalAddress } from '@sb/core/addresses';
import type { TotalsBreakdown } from '@sb/pricing';

import type { OrderTransactionRecord } from '../../payments/index.ts';
import type { OrderTotals } from '../../customers/index.ts';
import type { OrderState } from '../domain/status.ts';

export interface OrderAddress extends PostalAddress {
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string;
}

interface OrderProperty {
  readonly name: string;
  readonly value: string;
}

/** A line as the shopper bought it; its amounts are the totals', by the same identifier. */
interface DraftLine {
  readonly id: Uuid;
  readonly variantId: Uuid;
  readonly productId: Uuid;
  readonly title: string;
  readonly variantTitle: string;
  readonly sku: string | null;
  readonly imageId: Uuid | null;
  readonly quantity: number;
  readonly properties: readonly OrderProperty[];
  readonly taxable: boolean;
  readonly requiresShipping: boolean;
  readonly weightGrams: number | null;
}

/**
 * The order a cart becomes, frozen before the shopper pays: plain data, which the cart keeps while
 * it is locked.
 */
export interface OrderDraft {
  readonly cartId: Uuid;
  readonly email: string;
  readonly phone: string;
  readonly locale: string;
  readonly note: string;
  readonly attributes: readonly OrderProperty[];
  /** `null` when nothing ships. */
  readonly shippingAddress: OrderAddress | null;
  /** `null`: the shipping address. */
  readonly billingAddress: OrderAddress | null;
  readonly lines: readonly DraftLine[];
  readonly totals: TotalsBreakdown;
  /** Where the sale was taxed. */
  readonly taxedAt: { readonly countryCode: string; readonly regionCode: string } | null;
  /** `null` when there is nothing to pay. */
  readonly payment: {
    readonly provider: string;
    readonly name: string;
    readonly instructions: string;
  } | null;
  readonly test: boolean;
}

export interface PlacedOrder {
  readonly id: Uuid;
  readonly name: string;
  readonly statusToken: string;
}

export interface OrderSummary {
  readonly id: Uuid;
  readonly name: string;
  readonly statusTokenHash: string;
}

interface OrderAmounts {
  readonly subtotal: number;
  readonly discountTotal: number;
  readonly shippingTotal: number;
  readonly taxTotal: number;
  readonly total: number;
}

export interface OrderRecord extends OrderSummary, OrderState {
  readonly number: number;
  readonly cartId: Uuid;
  readonly customerId: Uuid | null;
  readonly email: string;
  readonly phone: string;
  readonly currencyCode: string;
  readonly amounts: OrderAmounts;
  readonly taxesIncluded: boolean;
  readonly shippingAddress: OrderAddress | null;
  readonly billingAddress: OrderAddress | null;
  readonly note: string;
  readonly attributes: readonly OrderProperty[];
  readonly test: boolean;
  readonly locale: string;
  readonly calculationVersion: number;
  readonly payment: OrderDraft['payment'];
  readonly placedAt: Date;
  readonly refunded: number;
  readonly tags: readonly string[];
  readonly cancelledAt: Date | null;
  readonly cancelReason: CancelReason | null;
  readonly version: number;
  readonly updatedAt: Date;
}

export type CancelReason = 'customer' | 'out_of_stock' | 'fraud' | 'unpaid' | 'other';

interface OrderLineRecord extends Omit<DraftLine, 'taxable'> {
  readonly position: number;
  readonly taxable: boolean;
  readonly unitPrice: number;
  readonly subtotal: number;
  readonly discount: number;
  readonly tax: number;
  readonly total: number;
}

interface OrderShippingRecord {
  readonly id: Uuid;
  readonly title: string;
  readonly code: string;
  readonly amount: number;
  readonly discount: number;
  readonly tax: number;
}

export interface OrderTaxRecord {
  readonly id: Uuid;
  /** One of the two is set. */
  readonly lineId: Uuid | null;
  readonly shippingLineId: Uuid | null;
  readonly title: string;
  readonly rate: string;
  readonly amount: number;
  readonly countryCode: string | null;
  readonly regionCode: string | null;
}

interface OrderDiscountRecord {
  readonly id: Uuid;
  readonly discountId: Uuid | null;
  readonly code: string | null;
  readonly title: string;
  readonly kind: string;
  readonly target: 'line' | 'order' | 'shipping';
  readonly amount: number;
}

/** What the timeline tells (commerce flows §7). */
export type OrderEventType =
  | 'placed'
  | 'paid'
  | 'oversold'
  | 'cancelled'
  | 'archived'
  | 'unarchived'
  | 'tags_changed'
  | 'comment';

export interface OrderEventData {
  readonly reason?: CancelReason;
  readonly restocked?: boolean;
  /** As TypeIDs. */
  readonly variantIds?: readonly string[];
  readonly added?: readonly string[];
  readonly removed?: readonly string[];
}

export interface OrderEventRecord {
  readonly id: Uuid;
  readonly type: OrderEventType;
  readonly data: OrderEventData;
}

export type OrderActor =
  | { readonly type: 'user' | 'shopper' | 'app'; readonly id: Uuid }
  | { readonly type: 'system'; readonly id: null };

/** An entry of the timeline with who caused it and when. */
export interface TimelineEntry extends OrderEventRecord {
  /** A staff member's own words. */
  readonly message: string | null;
  readonly actor: OrderActor;
  readonly createdAt: Date;
}

/** An order with everything in it. */
export interface WholeOrder {
  readonly order: OrderRecord;
  readonly lines: readonly OrderLineRecord[];
  readonly shipping: OrderShippingRecord | null;
  readonly taxes: readonly OrderTaxRecord[];
  readonly discounts: readonly OrderDiscountRecord[];
}

/** An order as a list shows it. */
export interface ListedOrder extends OrderRecord {
  /** Units over all lines. */
  readonly itemCount: number;
}

export interface TimePosition {
  readonly at: Date;
  readonly id: Uuid;
}

export interface OrderListQuery {
  readonly limit: number;
  readonly direction: 'asc' | 'desc';
  readonly after: TimePosition | null;
  /** Part of the number, the email or the name on an address. */
  readonly search?: string | undefined;
  readonly status?: OrderState['status'] | undefined;
  readonly financialStatus?: OrderState['financialStatus'] | undefined;
  readonly fulfillmentStatus?: OrderState['fulfillmentStatus'] | undefined;
  /** Whatever its case. */
  readonly tag?: string | undefined;
  readonly customerId?: Uuid | undefined;
  readonly placedAt?: Partial<Readonly<Record<'gte' | 'gt' | 'lte' | 'lt', Date>>> | undefined;
}

export interface OrderRepository {
  /** By when they were placed. */
  list(query: OrderListQuery): Promise<readonly ListedOrder[]>;
  /** With `lock`, the order stays locked until the unit ends. */
  find(id: Uuid, options: { readonly lock: boolean }): Promise<WholeOrder | null>;
  /** What may change of a placed order: its statuses, its cancellation, its tags, its version. */
  update(order: OrderRecord): Promise<void>;
  addEvent(orderId: Uuid, entry: TimelineEntry): Promise<void>;
  /** The newest first. */
  timeline(
    orderId: Uuid,
    after: TimePosition | null,
    limit: number,
  ): Promise<readonly TimelineEntry[]>;
  /**
   * The customer's real orders: how many were not cancelled and when the last of them was placed,
   * and the money received and not given back. Orders paid in a sandbox count for nothing.
   */
  totalsOf(customerId: Uuid): Promise<OrderTotals>;
  findByCart(cartId: Uuid): Promise<OrderSummary | null>;
  findByToken(statusTokenHash: string): Promise<WholeOrder | null>;
  /** Refused by the database when the cart has an order already. */
  insert(order: WholeOrder, events: readonly OrderEventRecord[]): Promise<void>;
}

export interface OrderTokens {
  /** The token of an order's status page: the same every time, and nobody else can make it. */
  create(orderId: Uuid): string;
  /** The token whose hash the order keeps, whichever key made it. */
  recover(orderId: Uuid, hash: string): string;
  hash(token: string): string;
}

export interface OrderEvents {
  record(
    kind: 'placed' | 'paid' | 'cancelled' | 'updated',
    order: { readonly id: Uuid; readonly test: boolean },
    actor: OrderActor,
    occurredAt: Date,
  ): Promise<void>;
}

export interface OrderDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly orders: () => OrderRepository;
  readonly numbers: { next(): Promise<{ readonly number: number; readonly name: string }> };
  readonly tokens: OrderTokens;
  readonly events: OrderEvents;
}

interface OrderStock {
  releaseOrder(
    orderId: Uuid,
    options: { readonly restock: boolean; readonly actor: OrderActor },
  ): Promise<void>;
}

interface OrderLedger {
  ofOrder(orderId: Uuid): Promise<readonly OrderTransactionRecord[]>;
  received(orderId: Uuid, provider: string, amount: Money): Promise<void>;
}

export interface ManagingDependencies extends Pick<
  OrderDependencies,
  'clock' | 'ids' | 'orders' | 'events'
> {
  readonly stock: OrderStock;
  readonly payments: OrderLedger;
}
