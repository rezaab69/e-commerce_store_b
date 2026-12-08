// What the billing module's use cases need from the outside world.
import type { Uuid } from '@sb/core';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import type { StoredOverride } from './store-entitlements.ts';

/** A store's plan entitlements as stored, and the overrides for the store. */
export interface StoredStoreEntitlements {
  readonly plan: unknown;
  readonly overrides: readonly StoredOverride[];
}

export interface StoredPlan {
  readonly id: Uuid;
  readonly entitlements: unknown;
}

export interface NewSubscription {
  readonly storeId: Uuid;
  readonly planId: Uuid;
  readonly trialEndsAt: Date;
  readonly now: Date;
}

export interface BillingRepository {
  /** The stored entitlements of each store that has a subscription. */
  entitlementsOf(storeIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, StoredStoreEntitlements>>;
  /** The latest version of the plan, if the catalog has it. */
  latestPlan(code: string): Promise<StoredPlan | null>;
  latestPlanIn(transaction: ControlTransaction, code: string): Promise<StoredPlan | null>;
  /** Adds the store's subscription unless it has one; whether it was added. */
  insertTrial(transaction: ControlTransaction, subscription: NewSubscription): Promise<boolean>;
}
