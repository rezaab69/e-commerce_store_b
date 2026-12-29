// What the discount use cases need (engineering standards §4): the store's discounts and their
// redemptions through a repository of the open unit of work, and what the catalog knows of the
// products and collections a discount names, and customers of the segments and customers it is for.
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';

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
  /** Only automatic ones, or only codes; `null`: both. */
  readonly automatic: boolean | null;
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
  /** The unique code that gave it, if one did. */
  readonly codeId: Uuid | null;
  /** What it takes off, in minor units. */
  readonly amount: number;
}

/** One code of a batch (DSC-007). */
export interface UniqueCode {
  readonly id: Uuid;
  readonly discountId: Uuid;
  /** As it was generated. */
  readonly code: string;
  /** The cart that used it, or is paying with it. */
  readonly usedBy: Uuid | null;
}

export interface CodeBatch {
  readonly id: Uuid;
  readonly discountId: Uuid;
  readonly prefix: string;
  readonly createdAt: Date;
}

/** A batch with how many of its codes there are, and how many were used. */
export type CountedBatch = CodeBatch & { readonly codes: number; readonly used: number };

/** The unique codes of discounts (DSC-007). */
export interface DiscountCodeRepository {
  /** In upper or lower case. */
  find(code: string): Promise<UniqueCode | null>;
  countOf(discountId: Uuid): Promise<number>;
  /** Leaves out codes that the store has already; how many it added. */
  add(
    batch: CodeBatch,
    codes: readonly { readonly id: Uuid; readonly code: string }[],
  ): Promise<number>;
  insertBatch(batch: CodeBatch): Promise<void>;
  /** Newest first. */
  batches(discountId: Uuid): Promise<readonly CountedBatch[]>;
  batch(discountId: Uuid, id: Uuid): Promise<CodeBatch | null>;
  codesOf(batchId: Uuid): Promise<readonly UniqueCode[]>;
  /** Deletes the codes nobody used, and the batch when none is left. */
  withdraw(batchId: Uuid): Promise<void>;
}

export interface DiscountRepository {
  list(query: DiscountListQuery): Promise<readonly Discount[]>;
  /** With `lock`, the row stays locked until the unit ends: its uses are then counted in turn. */
  find(id: Uuid, options: { readonly lock: boolean }): Promise<Discount | null>;
  /** In upper or lower case. */
  findByCode(code: string): Promise<Discount | null>;
  /** The automatic ones that apply now by their dates, in the order they are tried. */
  automatic(now: Date): Promise<readonly Discount[]>;
  /** How many automatic ones are turned on, besides `except`. */
  countAutomatic(except: Uuid | null): Promise<number>;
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

interface DiscountAudience {
  /** The names of the segments that exist, by identifier. */
  segmentNames(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>>;
  customerNames(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>>;
  /** Those of the segments that the customer is in now. */
  segmentsOf(customerId: Uuid, among: readonly Uuid[]): Promise<ReadonlySet<Uuid>>;
}

export interface DiscountDependencies {
  /** Whether the store's plan has automatic and "buy X, get Y" discounts (`discounts.automatic`). */
  readonly advanced: () => Promise<Result<void, AppError>>;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly discounts: () => DiscountRepository;
  readonly codes: () => DiscountCodeRepository;
  /** Random characters that nobody can guess, of the alphabet given. */
  readonly random: (length: number, alphabet: string) => string;
  readonly catalog: DiscountCatalog;
  readonly audience: DiscountAudience;
}
