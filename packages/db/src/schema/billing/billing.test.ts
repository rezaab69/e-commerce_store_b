import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { featureFlags, platformStaff } from '../platform/index.ts';
import { entitlementOverrides, plans, subscriptions } from './index.ts';

/** `<column> → <table> (<on delete>)` for each foreign key. */
function foreignKeys(table: PgTable): string[] {
  return getTableConfig(table).foreignKeys.map((key) => {
    const reference = key.reference();
    const from = reference.columns.map((column) => column.name).join(',');
    return `${from} → ${getTableConfig(reference.foreignTable).name} (${key.onDelete ?? 'no action'})`;
  });
}

const uniques = (table: PgTable): string[] => [
  ...getTableConfig(table).uniqueConstraints.map(({ name }) => name ?? ''),
  ...getTableConfig(table)
    .columns.filter((column) => column.isUnique)
    .map((column) => column.uniqueName ?? ''),
];

describe('the billing and platform tables (data model §3)', () => {
  it('keep the control plane in the platform schema', () => {
    for (const table of [plans, subscriptions, entitlementOverrides, featureFlags, platformStaff]) {
      expect(getTableConfig(table).schema).toBe('platform');
    }
  });

  it('link subscriptions, overrides and staff to what they belong to', () => {
    expect(foreignKeys(plans)).toEqual([]);
    expect(foreignKeys(subscriptions)).toEqual([
      'storeId → stores (cascade)',
      'organizationId → organizations (no action)',
      'planId → plans (no action)',
      'nextPlanId → plans (no action)',
    ]);
    expect(foreignKeys(entitlementOverrides)).toEqual([
      'storeId → stores (cascade)',
      'createdBy → users (set null)',
    ]);
    expect(foreignKeys(platformStaff)).toEqual(['userId → users (cascade)']);
  });

  it('version plans by code, give a store one subscription and one override per key', () => {
    expect(uniques(plans)).toContain('plans_code_version_key');
    expect(uniques(subscriptions)).toContain('subscriptions_store_id_key');
    expect(uniques(entitlementOverrides)).toContain('entitlement_overrides_store_id_key_key');
    expect(uniques(featureFlags)).toContain('feature_flags_key_key');
    expect(uniques(platformStaff)).toContain('platform_staff_user_id_key');
  });

  it('allow only the documented statuses, intervals, visibilities and roles', () => {
    expect(getTableConfig(plans).checks.map(({ name }) => name)).toContain(
      'plans_visibility_check',
    );
    expect(getTableConfig(subscriptions).checks.map(({ name }) => name)).toEqual([
      'subscriptions_status_check',
      'subscriptions_billing_interval_check',
      'subscriptions_next_check',
      'subscriptions_past_due_check',
      'subscriptions_anchor_day_check',
      'subscriptions_period_check',
    ]);
    expect(getTableConfig(platformStaff).checks.map(({ name }) => name)).toEqual([
      'platform_staff_role_check',
    ]);
  });
});
