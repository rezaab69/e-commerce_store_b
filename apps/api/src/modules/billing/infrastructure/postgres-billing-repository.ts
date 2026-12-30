// The billing tables (data model §3): plans, subscriptions and entitlement overrides. Reads for
// the entitlements cache run on their own, outside any transaction; starting a trial joins the
// caller's transaction.
import type { Uuid } from '@sb/core';
import {
  billingDetails,
  entitlementOverrides,
  plans,
  type RuntimeDatabase,
  subscriptions,
} from '@sb/db';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';

import type { ControlTransaction } from '../../../runtime/database/control-transaction.ts';
import { hasEndlessTrial, type SubscriptionStatus } from '../domain/subscription.ts';
import type { StoredOverride } from '../application/store-entitlements.ts';
import type {
  BillingRepository,
  NewSubscription,
  StoredPlan,
  StoredStoreEntitlements,
} from '../application/ports.ts';

type Reader = Pick<RuntimeDatabase, 'select'>;

async function latestPlan(reader: Reader, code: string): Promise<StoredPlan | null> {
  const [row] = await reader
    .select({ id: plans.id, entitlements: plans.entitlements })
    .from(plans)
    // A legacy version is only kept by the stores that have it.
    .where(and(eq(plans.code, code), ne(plans.visibility, 'legacy')))
    .orderBy(desc(plans.version))
    .limit(1);
  // Verified boundary: ids are the UUIDs the database generated.
  return row === undefined ? null : { id: row.id as Uuid, entitlements: row.entitlements };
}

export class PostgresBillingRepository implements BillingRepository {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  async entitlementsOf(
    storeIds: readonly Uuid[],
  ): Promise<ReadonlyMap<Uuid, StoredStoreEntitlements>> {
    if (storeIds.length === 0) return new Map();
    const ids = [...storeIds];
    const [planRows, overrideRows] = await Promise.all([
      this.#db
        .select({
          storeId: subscriptions.storeId,
          status: subscriptions.status,
          trialEndsAt: subscriptions.trialEndsAt,
          entitlements: plans.entitlements,
        })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(inArray(subscriptions.storeId, ids)),
      this.#db
        .select({
          storeId: entitlementOverrides.storeId,
          key: entitlementOverrides.key,
          value: entitlementOverrides.value,
          expiresAt: entitlementOverrides.expiresAt,
        })
        .from(entitlementOverrides)
        .where(inArray(entitlementOverrides.storeId, ids)),
    ]);
    const overrides = new Map<string, StoredOverride[]>();
    for (const { storeId, ...override } of overrideRows) {
      overrides.set(storeId, [...(overrides.get(storeId) ?? []), override]);
    }
    // Verified boundary: store_id holds the UUIDs this module was given.
    return new Map(
      planRows.map((row) => [
        row.storeId as Uuid,
        {
          plan: row.entitlements,
          overrides: overrides.get(row.storeId) ?? [],
          isDevelopment: hasEndlessTrial(row),
        },
      ]),
    );
  }

  async subscriptionStatus(storeId: Uuid): Promise<SubscriptionStatus | null> {
    const [row] = await this.#db
      .select({ status: subscriptions.status })
      .from(subscriptions)
      .where(eq(subscriptions.storeId, storeId));
    return row?.status ?? null;
  }

  async billingEmail(storeId: Uuid): Promise<string | null> {
    const [row] = await this.#db
      .select({ email: billingDetails.email })
      .from(subscriptions)
      .innerJoin(billingDetails, eq(billingDetails.organizationId, subscriptions.organizationId))
      .where(eq(subscriptions.storeId, storeId));
    return row?.email ?? null;
  }

  latestPlan(code: string): Promise<StoredPlan | null> {
    return latestPlan(this.#db, code);
  }

  latestPlanIn(transaction: ControlTransaction, code: string): Promise<StoredPlan | null> {
    return latestPlan(transaction, code);
  }

  async insertTrial(
    transaction: ControlTransaction,
    subscription: NewSubscription,
  ): Promise<boolean> {
    const { organization } = subscription;
    await transaction
      .insert(billingDetails)
      .values({
        organizationId: organization.id,
        legalName: organization.name,
        email: organization.email,
        taxId: '',
        address: '',
        countryCode: organization.countryCode,
        version: 1,
        createdAt: subscription.now,
        updatedAt: subscription.now,
      })
      .onConflictDoNothing();
    const inserted = await transaction
      .insert(subscriptions)
      .values({
        storeId: subscription.storeId,
        organizationId: organization.id,
        planId: subscription.planId,
        status: 'trialing',
        trialEndsAt: subscription.trialEndsAt,
        cancelAtPeriodEnd: false,
        nextLookAt: subscription.now,
        createdAt: subscription.now,
        updatedAt: subscription.now,
      })
      .onConflictDoNothing({ target: subscriptions.storeId })
      .returning({ id: subscriptions.id });
    return inserted.length > 0;
  }
}
