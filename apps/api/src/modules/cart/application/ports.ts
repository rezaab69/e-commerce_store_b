// What the cart use cases need (engineering standards §4): the store's carts through a repository of
// the open unit of work, the variants shoppers can buy (catalog) and their stock (inventory), and
// the cart's tokens.
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';

import type { Basket, EvaluatedCode } from '../../discounts/index.ts';
import type { CartLineRecord, CartProperty, LiveStock, LiveVariant } from '../domain/cart.ts';

type CartStatus = 'active' | 'locked' | 'completed' | 'expired';

export interface CartRecord {
  readonly id: Uuid;
  readonly tokenHash: string;
  /** Whose it is once a signed-in customer claimed it (CRT-004). */
  readonly customerId: Uuid | null;
  /** Once the checkout captured it (P4-WP7). */
  readonly email: string | null;
  readonly status: CartStatus;
  readonly currencyCode: string;
  /** As the merchant writes them; at most one (commerce flows §9). */
  readonly discountCodes: readonly string[];
  readonly note: string | null;
  readonly attributes: readonly CartProperty[];
  readonly version: number;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** What a change writes to the cart itself; every change moves its version on. */
export interface CartChange {
  readonly tokenHash?: string;
  readonly customerId?: Uuid;
  readonly discountCodes?: readonly string[];
  readonly note?: string | null;
  readonly attributes?: readonly CartProperty[];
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
  /** Moves the cart's expiry on without a change of version. */
  touch(id: Uuid, expiresAt: Date): Promise<void>;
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
  /** What each code does to the cart as it is now. */
  evaluate(codes: readonly string[], basket: Basket): Promise<readonly EvaluatedCode[]>;
  /** The code as the merchant writes it when it applies, or `discount_not_applicable`. */
  check(code: string, basket: Basket): Promise<Result<string, AppError>>;
}

/** How the store charges tax, as the totals engine takes it. */
export interface CartTaxes {
  readonly pricesIncludeTax: boolean;
  readonly taxShipping: boolean;
  readonly rates: readonly { readonly name: string; readonly rate: string }[];
}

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
  readonly taxes: { beforeDestination(): Promise<CartTaxes> };
  readonly tokens: CartTokens;
  /** How long a cart lives after its last visit (CRT-001: 30 days unless configured). */
  readonly lifetimeDays: number;
}
