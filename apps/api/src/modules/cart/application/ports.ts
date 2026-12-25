// What the cart use cases need (engineering standards §4): the store's carts through a repository of
// the open unit of work, the variants shoppers can buy (catalog) and their stock (inventory), and
// the cart's tokens.
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';

import type { Basket, EvaluatedDiscount } from '../../discounts/index.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { PaymentSessions } from '../../payments/index.ts';
import type { ShippingQuote } from '../../shipping/index.ts';
import type { CheckoutAddress, CheckoutSnapshot } from '../domain/checkout.ts';
import type { CartLineRecord, CartProperty, LiveStock, LiveVariant } from '../domain/cart.ts';

/** Where the visit began in which a shopper filled the cart or went to the checkout (MKT-001). */
export interface CartAttribution {
  readonly sessionId: Uuid;
  /** A campaign's source, a site's name, or `direct`. */
  readonly source: string;
  readonly medium: string | null;
  readonly campaign: string | null;
}

export interface FixedShipping {
  readonly name: string;
  readonly amount: number;
}

type CartStatus = 'active' | 'locked' | 'completed' | 'expired';

export interface CartRecord {
  readonly id: Uuid;
  readonly tokenHash: string;
  /** Whose it is once a signed-in customer claimed it (CRT-004). */
  readonly customerId: Uuid | null;
  /** Once the checkout captured it. */
  readonly email: string | null;
  readonly phone: string;
  readonly shippingAddress: CheckoutAddress | null;
  /** `null`: the shipping address. */
  readonly billingAddress: CheckoutAddress | null;
  /** The rate the shopper chose, by its code; what it costs is asked each time. */
  readonly shippingRateCode: string | null;
  readonly marketingOptIn: boolean;
  /** When the checkout first captured an email. */
  readonly checkoutStartedAt: Date | null;
  /** Of the token in the link of a recovery email (CHK-010), which opens the cart as its own does. */
  readonly recoveryTokenHash: string | null;
  /** When the cart was first opened by that link. */
  readonly recoveryOpenedAt: Date | null;
  /** While it is being paid for: what the checkout froze. */
  readonly snapshot: CheckoutSnapshot | null;
  readonly status: CartStatus;
  readonly currencyCode: string;
  /** As the merchant writes them; at most one (commerce flows §9). */
  readonly discountCodes: readonly string[];
  readonly note: string | null;
  readonly attributes: readonly CartProperty[];
  /** Where its shopper came from; null while nobody can tell (MKT-001). */
  readonly attribution: CartAttribution | null;
  /** Filled by staff for a customer (ORD-008), who pays it and changes nothing in it. */
  readonly isPrepared: boolean;
  /** The shipping staff agreed on, in the place of the store's rates. */
  readonly fixedShipping: FixedShipping | null;
  readonly version: number;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** What a change writes to the cart itself; every change moves its version on. */
export interface CartChange {
  readonly tokenHash?: string;
  readonly customerId?: Uuid | null;
  readonly fixedShipping?: FixedShipping | null;
  readonly discountCodes?: readonly string[];
  readonly note?: string | null;
  readonly attributes?: readonly CartProperty[];
  readonly email?: string | null;
  readonly phone?: string;
  readonly shippingAddress?: CheckoutAddress | null;
  readonly billingAddress?: CheckoutAddress | null;
  readonly shippingRateCode?: string | null;
  readonly marketingOptIn?: boolean;
  readonly checkoutStartedAt?: Date;
  readonly version: number;
  readonly expiresAt: Date;
  readonly updatedAt: Date;
}

/** What the shopper sees of a line now, kept as what they last saw. */
export interface SeenState {
  readonly lineId: Uuid;
  readonly seenPriceAmount: number;
  readonly seenAvailable: boolean;
  readonly productTitle: string;
  readonly variantTitle: string;
}

export interface CartRepository {
  /** With `lock`, the cart's row stays locked until the unit ends: its changes are serialized. */
  find(id: Uuid, options: { readonly lock: boolean }): Promise<CartRecord | null>;
  /**
   * The customer's active carts and the cart `deviceCartId` if it is active, locked in one order,
   * so that two devices signing in at once wait for each other; the last changed first.
   */
  claimable(customerId: Uuid, deviceCartId: Uuid | null): Promise<readonly CartRecord[]>;
  /** With its lines. */
  deleteCart(id: Uuid): Promise<void>;
  /** In position order. */
  lines(cartId: Uuid): Promise<readonly CartLineRecord[]>;
  insertCart(record: CartRecord): Promise<void>;
  updateCart(id: Uuid, change: CartChange): Promise<void>;
  /** Locks an active cart for the payment of `snapshot`; its version stays. */
  lock(id: Uuid, snapshot: CheckoutSnapshot, until: Date): Promise<void>;
  unlock(id: Uuid): Promise<void>;
  complete(id: Uuid, now: Date): Promise<void>;
  overdue(
    before: Date,
    limit: number,
  ): Promise<readonly { readonly cartId: Uuid; readonly paymentSessionId: Uuid }[]>;
  /** Moves the cart's expiry on without a change of version. */
  touch(id: Uuid, expiresAt: Date): Promise<void>;
  /** The shopper came back by the link of the recovery email. */
  opened(id: Uuid, now: Date): Promise<void>;
  /** The token its link may carry from now on. */
  setLinkToken(id: Uuid, hash: string): Promise<void>;
  insertLine(cartId: Uuid, line: CartLineRecord, now: Date): Promise<void>;
  updateLine(
    lineId: Uuid,
    change: { readonly quantity?: number; readonly properties?: readonly CartProperty[] },
    now: Date,
  ): Promise<void>;
  deleteLine(lineId: Uuid): Promise<void>;
  saveSeen(seen: readonly SeenState[], now: Date): Promise<void>;
  /**
   * The nightly cleanup (security §11): deletes up to `limit` carts that are neither locked nor
   * completed and expired before `now`, or, with an email (an abandoned checkout), before
   * `withEmailBefore`; marks the others with an email that have expired. Answers how many it deleted.
   */
  deleteExpired(now: Date, withEmailBefore: Date, limit: number): Promise<number>;
}

/** A variant shoppers can buy, as a line shows it. */
export interface CartVariant extends LiveVariant {
  readonly id: Uuid;
  readonly productId: Uuid;
  readonly productHandle: string;
  readonly sku: string | null;
  readonly optionValues: readonly string[];
  readonly compareAtAmount: number | null;
  readonly imageId: Uuid | null;
  readonly requiresShipping: boolean;
  readonly weightGrams: number | null;
}

interface CartCatalog {
  /** The variants among `ids` shoppers can buy now; the others are absent. */
  cartVariants(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, CartVariant>>;
}

interface CartStock {
  /** The stock of the live variants among `ids`; the others are absent. */
  stockOf(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, LiveStock>>;
}

interface CartDiscountCodes {
  /** What each code and the store's automatic discounts do to the cart as it is now. */
  evaluate(codes: readonly string[], basket: Basket): Promise<readonly EvaluatedDiscount[]>;
  /** The code as the merchant writes it when it applies, or `discount_not_applicable`. */
  check(code: string, basket: Basket): Promise<Result<string, AppError>>;
}

/** How the store charges tax, as the totals engine takes it. */
export interface CartTaxes {
  readonly pricesIncludeTax: boolean;
  readonly taxShipping: boolean;
  readonly rates: readonly { readonly name: string; readonly rate: string }[];
  /** Where the sale is taxed; `null` before the destination is known. */
  readonly place: TaxedPlace | null;
}

interface TaxedPlace {
  readonly countryCode: string;
  readonly regionCode: string;
}

interface ShippedPlace extends TaxedPlace {
  readonly city?: string;
  readonly postalCode?: string;
}

interface CartShipping {
  /** What shipping the lines costs, for goods worth `merchandiseAmount` after discounts. */
  quote(
    lines: readonly {
      readonly quantity: number;
      readonly requiresShipping: boolean;
      readonly weightGrams: number | null;
    }[],
    merchandiseAmount: number,
    destination: ShippedPlace,
  ): Promise<ShippingQuote>;
}

export interface CartEvents {
  /** The cart's checkout captured an email for the first time. */
  checkoutStarted(cartId: Uuid, occurredAt: Date): Promise<void>;
  /** Its shopper stayed away (CHK-010). */
  checkoutAbandoned(cartId: Uuid, occurredAt: Date): Promise<void>;
}

/** Longer than anybody waits: a prepared cart goes with its draft. */
export const PREPARED_LIFETIME_DAYS = 3_650;

export interface CartTokens {
  /** A new token: secret, unguessable. */
  create(): string;
  /** What the cart keeps of a token. */
  hash(token: string): string;
  /** Whether `token` is the one whose hash the cart keeps, in constant time. */
  matches(token: string, hash: string): boolean;
}

export interface CartDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly carts: () => CartRepository;
  readonly catalog: CartCatalog;
  readonly stock: CartStock;
  readonly discounts: CartDiscountCodes;
  /** What carts hold while they are being paid for. */
  readonly holds: { heldBy(cartId: Uuid): Promise<ReadonlyMap<Uuid, number>> };
  readonly shipping: CartShipping;
  readonly events: CartEvents;
  readonly taxes: {
    beforeDestination(): Promise<CartTaxes>;
    forSale(addresses: {
      readonly shipping: TaxedPlace | null;
      readonly billing: TaxedPlace | null;
    }): Promise<CartTaxes>;
  };
  readonly tokens: CartTokens;
  /** How long a cart lives after its last visit (CRT-001: 30 days unless configured). */
  readonly lifetimeDays: number;
}

export interface CartLockDependencies {
  readonly clock: Clock;
  readonly units: { run<T>(context: StoreContext, fn: () => Promise<T>): Promise<T> };
  readonly carts: () => CartRepository;
  readonly payments: Pick<PaymentSessions, 'cancel' | 'isReturned'>;
  readonly stock: { release(cartId: Uuid, as: 'released' | 'expired'): Promise<void> };
  readonly discounts: { release(cartId: Uuid): Promise<void> };
}
