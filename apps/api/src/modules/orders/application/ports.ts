// What the orders use cases need, and the shapes of an order (data model §6; commerce flows §4.1).
import type { Clock, CurrencyCode, IdGenerator, Money, Uuid } from '@sb/core';
import type { PostalAddress } from '@sb/core/addresses';
import type { TotalsBreakdown } from '@sb/pricing';

import type { OrderTransactionRecord, PaymentStanding } from '../../payments/index.ts';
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

export interface OrderLineRecord extends Omit<DraftLine, 'taxable'> {
  readonly position: number;
  readonly taxable: boolean;
  readonly unitPrice: number;
  readonly subtotal: number;
  readonly discount: number;
  readonly tax: number;
  readonly total: number;
  /** Units, by what became of them (domain/after-sale.ts). */
  readonly fulfilled: number;
  readonly refunded: number;
  readonly removed: number;
}

export interface Tracking {
  /** Empty while nobody gave them. */
  readonly trackingCompany: string;
  readonly trackingNumber: string;
  readonly trackingUrl: string;
}

/** What was sent together. */
export interface FulfillmentRecord extends Tracking {
  readonly id: Uuid;
  readonly status: 'pending' | 'shipped' | 'delivered' | 'cancelled';
  readonly shippedAt: Date;
  readonly updatedAt: Date;
  readonly lines: readonly { readonly lineId: Uuid; readonly quantity: number }[];
}

export type RefundReason = 'returned' | 'damaged' | 'out_of_stock' | 'customer' | 'other';

interface RefundLineRecord {
  readonly lineId: Uuid;
  readonly quantity: number;
  /** The units' share of the line. */
  readonly amount: number;
  readonly restock: boolean;
}

export interface RefundRecord {
  readonly id: Uuid;
  readonly status: 'pending' | 'succeeded' | 'failed';
  readonly method: 'provider' | 'manual';
  readonly amount: number;
  readonly shippingAmount: number;
  readonly reason: RefundReason;
  readonly note: string;
  readonly errorCode: string | null;
  readonly transactionId: Uuid | null;
  readonly createdBy: Uuid | null;
  readonly createdAt: Date;
  readonly settledAt: Date | null;
  readonly lines: readonly RefundLineRecord[];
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
  | 'comment'
  | 'fulfilled'
  | 'tracking_changed'
  | 'refunded'
  | 'refund_failed';

export interface OrderEventData {
  readonly reason?: CancelReason;
  readonly restocked?: boolean;
  /** As TypeIDs. */
  readonly variantIds?: readonly string[];
  readonly added?: readonly string[];
  readonly removed?: readonly string[];
  /** Units sent. */
  readonly units?: number;
  /** Of a refund. */
  readonly amount?: { readonly amount: number; readonly currency: string };
  readonly refundMethod?: RefundRecord['method'];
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
  /** The oldest first, both. */
  readonly fulfillments: readonly FulfillmentRecord[];
  readonly refunds: readonly RefundRecord[];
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
  /**
   * What may change of a placed order: its statuses, its cancellation, its tags, what was given
   * back, its version.
   */
  update(order: OrderRecord): Promise<void>;
  /** What became of the lines' units. */
  saveUnits(lines: readonly OrderLineRecord[]): Promise<void>;
  addFulfillment(orderId: Uuid, fulfillment: FulfillmentRecord): Promise<void>;
  saveTracking(fulfillment: FulfillmentRecord): Promise<void>;
  /** Refused by the database while another refund of the order is pending. */
  addRefund(orderId: Uuid, refund: RefundRecord): Promise<void>;
  /** The outcome of a pending refund. */
  settleRefund(refund: RefundRecord): Promise<void>;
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
    kind: OrderEventKind,
    order: { readonly id: Uuid; readonly test: boolean },
    actor: OrderActor,
    occurredAt: Date,
    /** The fulfillment or refund it is about, where it is about one. */
    about?: Uuid,
  ): Promise<void>;
}

export type OrderEventKind =
  | 'placed'
  | 'paid'
  | 'cancelled'
  | 'updated'
  | 'fulfilled'
  | 'tracking_updated'
  | 'refund_requested'
  | 'refunded';

export interface OrderDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly orders: () => OrderRepository;
  readonly numbers: { next(): Promise<{ readonly number: number; readonly name: string }> };
  readonly tokens: OrderTokens;
  readonly events: OrderEvents;
}

interface StockUnits {
  readonly variantId: Uuid;
  readonly quantity: number;
}

interface OrderStock {
  releaseOrder(
    orderId: Uuid,
    options: { readonly restock: boolean; readonly actor: OrderActor },
  ): Promise<void>;
  /** As `releaseOrder`, for some units. */
  releaseUnits(
    orderId: Uuid,
    units: readonly StockUnits[],
    options: { readonly restock: boolean; readonly actor: OrderActor },
  ): Promise<void>;
  fulfill(orderId: Uuid, units: readonly StockUnits[], actor: OrderActor): Promise<void>;
  /** Units that were sent came back. */
  restock(orderId: Uuid, units: readonly StockUnits[], actor: OrderActor): Promise<void>;
}

interface OrderLedger {
  ofOrder(orderId: Uuid): Promise<readonly OrderTransactionRecord[]>;
  received(orderId: Uuid, provider: string, amount: Money): Promise<void>;
  /** Staff gave money back themselves; its transaction. */
  returned(orderId: Uuid, refund: { readonly id: Uuid; readonly amount: Money }): Promise<Uuid>;
  standing(orderId: Uuid, currency: CurrencyCode): Promise<PaymentStanding>;
}

export interface ManagingDependencies extends Pick<
  OrderDependencies,
  'clock' | 'ids' | 'orders' | 'events'
> {
  readonly stock: OrderStock;
  readonly payments: OrderLedger;
}
