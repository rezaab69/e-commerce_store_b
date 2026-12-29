// What the billing module's use cases need from the outside world.
import type { Uuid } from '@sb/core';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import type { SubscriptionStatus } from '../domain/subscription.ts';
import type { StoredOverride } from './store-entitlements.ts';

/** A store's plan entitlements as stored, and the overrides for the store. */
export interface StoredStoreEntitlements {
  readonly plan: unknown;
  readonly overrides: readonly StoredOverride[];
  /** A partner's store to build in (ADR-027). */
  readonly isDevelopment?: boolean;
}

export interface StoredPlan {
  readonly id: Uuid;
  readonly entitlements: unknown;
}

/** Who will pay for the store. */
export interface PayingOrganization {
  readonly id: Uuid;
  readonly name: string;
  readonly email: string;
  readonly countryCode: string;
}

export interface NewSubscription {
  readonly storeId: Uuid;
  readonly organization: PayingOrganization;
  readonly planId: Uuid;
  /** `null` for a trial without an end. */
  readonly trialEndsAt: Date | null;
  readonly now: Date;
}

export interface BillingRepository {
  subscriptionStatus(storeId: Uuid): Promise<SubscriptionStatus | null>;
  billingEmail(storeId: Uuid): Promise<string | null>;
  /** The stored entitlements of each store that has a subscription. */
  entitlementsOf(storeIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, StoredStoreEntitlements>>;
  /** The latest version of the plan, if the catalog has it. */
  latestPlan(code: string): Promise<StoredPlan | null>;
  latestPlanIn(transaction: ControlTransaction, code: string): Promise<StoredPlan | null>;
  /**
   * Adds the store's subscription unless it has one, and its organization's billing details unless
   * it has them; whether the subscription was added.
   */
  insertTrial(transaction: ControlTransaction, subscription: NewSubscription): Promise<boolean>;
}
