// The provisioning steps of P1 (P1.2.4): the store's settings row and its counters, each written in
// a unit of work of the store, through a tenant repository, so row-level security applies, and
// each a no-op when its rows exist already. Later phases add steps for a location, menus and a
// theme.
import type { Clock } from '@sb/core';
import { storeCounters, storeSettings } from '@sb/db';

import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { ProvisioningStep, Store } from '../application/ports.ts';

/** Countries that weigh in pounds; the rest of the world uses kilograms. */
const POUND_COUNTRIES: ReadonlySet<string> = new Set(['US', 'LR', 'MM']);

/** The first order is #1001: the counter holds the last number used. */
const FIRST_ORDER_NUMBER = 1001;

/** The rows every store starts with, in `tenant.store_settings` and `tenant.store_counters`. */
class StoreDefaults extends TenantRepository {
  async ensureSettings(countryCode: string, now: Date): Promise<void> {
    await this.tx
      .insert(storeSettings)
      .values({
        storeId: this.storeId,
        pricesIncludeTax: false,
        taxShipping: false,
        orderNumberPrefix: '#',
        orderNumberSuffix: '',
        weightUnit: POUND_COUNTRIES.has(countryCode) ? 'lb' : 'kg',
        // A new store takes test payments only, until payments are set up (P4).
        isTestMode: true,
        storefrontPasswordEnabled: false,
        general: {},
        checkout: {},
        customerAccounts: {},
        seo: {},
        tracking: {},
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: storeSettings.storeId });
  }

  async ensureCounters(): Promise<void> {
    await this.tx
      .insert(storeCounters)
      .values([
        { storeId: this.storeId, key: 'order_number', value: FIRST_ORDER_NUMBER - 1 },
        { storeId: this.storeId, key: 'invoice_number', value: 0 },
      ])
      .onConflictDoNothing({ target: [storeCounters.storeId, storeCounters.key] });
  }
}

function provisioning(store: Store): StoreContext {
  return { storeId: store.id, actor: { kind: 'system', task: 'provisioning' } };
}

export function settingsStep(units: UnitOfWork, clock: Clock): ProvisioningStep {
  return {
    key: 'settings',
    run: (store: Store) =>
      units.run(provisioning(store), () =>
        new StoreDefaults(units.scope).ensureSettings(store.countryCode, clock.now()),
      ),
  };
}

export function countersStep(units: UnitOfWork): ProvisioningStep {
  return {
    key: 'counters',
    run: (store: Store) =>
      units.run(provisioning(store), () => new StoreDefaults(units.scope).ensureCounters()),
  };
}
