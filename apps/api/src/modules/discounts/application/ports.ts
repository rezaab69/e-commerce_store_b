// What the discount use cases need (engineering standards §4): the store's discounts and their
// redemptions through a repository of the open unit of work, and what the catalog knows of the
// products and collections a discount names.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { Discount, DiscountState } from '../domain/discount.ts';

export interface DiscountListQuery {
  readonly limit: number;
  readonly sort: {
    readonly field: 'createdAt' | 'updatedAt';
    readonly direction: 'asc' | 'desc';
  };
  readonly after: { readonly value: Date; readonly id: Uuid } | null;
  readonly search: string | null;
  readonly state: DiscountState | null;
  /** The moment `state` is of. */
  readonly now: Date;
}

/** Who uses a discount, and with which cart. */
export interface Redeemer {
  readonly cartId: Uuid;
  readonly customerId: Uuid | null;
  readonly email: string | null;
}

export interface Redemption extends Redeemer {
  readonly id: Uuid;
  readonly discountId: Uuid;
  /** What it takes off, in minor units. */
  readonly amount: number;
}

export interface DiscountRepository {
  list(query: DiscountListQuery): Promise<readonly Discount[]>;
  /** With `lock`, the row stays locked until the unit ends: its uses are then counted in turn. */
  find(id: Uuid, options: { readonly lock: boolean }): Promise<Discount | null>;
  /** In upper or lower case. */
  findByCode(code: string): Promise<Discount | null>;
  /** With its targets; `false` when the store has a discount with this code. */
  insert(discount: Discount): Promise<boolean>;
  /** Replaces its fields and targets, never its count of uses; `false` when the code is taken. */
  update(discount: Discount): Promise<boolean>;
  delete(id: Uuid): Promise<void>;
  /** Uses by this customer or this email in other carts, and whether this cart has used it. */
  usesOf(
    discountId: Uuid,
    redeemer: Redeemer,
  ): Promise<{ readonly own: boolean; readonly byCustomer: number }>;
  /** Counts one more use, unless its limit is reached: one conditional update. */
  take(discountId: Uuid): Promise<boolean>;
  insertRedemption(redemption: Redemption, now: Date): Promise<void>;
  /** Rewrites who uses it and for how much, of the cart's own redemption. */
  updateRedemption(redemption: Omit<Redemption, 'id'>): Promise<void>;
  /** Deletes the cart's redemptions that no order has, and counts each as a use less. */
  release(cartId: Uuid): Promise<void>;
  /** The cart's redemptions belong to an order now, and to its customer. */
  assignOrder(cartId: Uuid, orderId: Uuid, customerId: Uuid | null): Promise<void>;
}

interface DiscountCatalog {
  /** The titles of those that exist, by identifier. */
  productTitles(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>>;
  collectionTitles(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>>;
  /** Which of `collectionIds` each product is in; products in none are absent. */
  membershipsOf(
    productIds: readonly Uuid[],
    collectionIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, ReadonlySet<Uuid>>>;
}

export interface DiscountDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly discounts: () => DiscountRepository;
  readonly catalog: DiscountCatalog;
}
