// What platform staff write of billing (data model §3): credit, and exceptions to a store's plan.
import type { Uuid } from '@sb/core';
import { billingCredits, entitlementOverrides, plans } from '@sb/db';
import { and, eq } from 'drizzle-orm';

import type { StaffBillingRecords } from '../application/staff-billing.ts';

export const staffBillingRecords: StaffBillingRecords = {
  async currencies(tx) {
    const rows = await tx.selectDistinct({ code: plans.currencyCode }).from(plans);
    return rows.map(({ code }) => code);
  },
  async grant(tx, { amount, currencyCode, now, organizationId, reason, requestId }) {
    const inserted = await tx
      .insert(billingCredits)
      .values({
        id: requestId,
        organizationId,
        amount,
        currencyCode,
        reason,
        invoiceId: null,
        createdAt: now,
      })
      .onConflictDoNothing({ target: billingCredits.id })
      .returning({ id: billingCredits.id });
    if (inserted.length > 0) return true;
    const [before] = await tx
      .select({ id: billingCredits.id })
      .from(billingCredits)
      .where(
        and(
          eq(billingCredits.id, requestId),
          eq(billingCredits.organizationId, organizationId),
          eq(billingCredits.amount, amount),
          eq(billingCredits.currencyCode, currencyCode),
        ),
      );
    return before === undefined ? 'conflict' : false;
  },
  async setOverride(tx, { expiresAt, key, now, reason, staffId, storeId, value }) {
    const written = { value, reason, expiresAt, createdBy: staffId, updatedAt: now };
    await tx
      .insert(entitlementOverrides)
      .values({ storeId, key, ...written, createdAt: now })
      .onConflictDoUpdate({
        target: [entitlementOverrides.storeId, entitlementOverrides.key],
        set: written,
      });
  },
  async removeOverride(tx, storeId: Uuid, key) {
    const removed = await tx
      .delete(entitlementOverrides)
      .where(and(eq(entitlementOverrides.storeId, storeId), eq(entitlementOverrides.key, key)))
      .returning({ id: entitlementOverrides.id });
    return removed.length > 0;
  },
};
