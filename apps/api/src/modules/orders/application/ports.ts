// What the orders use cases need, and the shapes of an order (data model §6; commerce flows §4.1).
import type { Clock, IdGenerator, Uuid } from '@sb/core';
import type { PostalAddress } from '@sb/core/addresses';
import type { TotalsBreakdown } from '@sb/pricing';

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

type FinancialStatus =
  'pending' | 'authorized' | 'paid' | 'partially_refunded' | 'refunded' | 'voided';

type FulfillmentStatus = 'unfulfilled' | 'partially_fulfilled' | 'fulfilled' | 'not_required';

export interface OrderRecord extends OrderSummary {
  readonly number: number;
  readonly cartId: Uuid;
  readonly customerId: Uuid | null;
  readonly email: string;
  readonly phone: string;
  readonly currencyCode: string;
  readonly amounts: OrderAmounts;
  readonly taxesIncluded: boolean;
  readonly financialStatus: FinancialStatus;
  readonly fulfillmentStatus: FulfillmentStatus;
  readonly status: 'open' | 'archived' | 'cancelled';
  readonly shippingAddress: OrderAddress | null;
  readonly billingAddress: OrderAddress | null;
  readonly note: string;
  readonly attributes: readonly OrderProperty[];
  readonly test: boolean;
  readonly locale: string;
  readonly calculationVersion: number;
  readonly payment: OrderDraft['payment'];
  readonly placedAt: Date;
}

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

export interface OrderEventRecord {
  readonly id: Uuid;
  readonly type: string;
  readonly data: Readonly<Record<string, unknown>>;
}

/** An order with everything in it. */
export interface WholeOrder {
  readonly order: OrderRecord;
  readonly lines: readonly OrderLineRecord[];
  readonly shipping: OrderShippingRecord | null;
  readonly taxes: readonly OrderTaxRecord[];
  readonly discounts: readonly OrderDiscountRecord[];
}

export interface OrderRepository {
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
    kind: 'placed' | 'paid',
    order: { readonly id: Uuid; readonly customerId: Uuid | null; readonly test: boolean },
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
