// The provisioning steps of P1 (P1.2.4): the store's settings row and its counters, each written in
// the store's tenant transaction (`withStore`), so row-level security applies, and each a no-op
// when its rows exist already. Later phases add steps for a location, menus and a theme.
import type { Clock } from '@sb/core';
import { storeCounters, storeSettings } from '@sb/db';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { ProvisioningStep, Store } from '../application/ports.ts';

/** Countries that weigh in pounds; the rest of the world uses kilograms. */
const POUND_COUNTRIES: ReadonlySet<string> = new Set(['US', 'LR', 'MM']);

/** The first order is #1001: the counter holds the last number used. */
const FIRST_ORDER_NUMBER = 1001;

export function settingsStep(units: UnitOfWork, clock: Clock): ProvisioningStep {
  return {
    key: 'settings',
    run: (store: Store) =>
      units.run(store.id, async () => {
        const now = clock.now();
        await units.transaction
          .insert(storeSettings)
          .values({
            storeId: store.id,
            pricesIncludeTax: false,
            taxShipping: false,
            orderNumberPrefix: '#',
            orderNumberSuffix: '',
            weightUnit: POUND_COUNTRIES.has(store.countryCode) ? 'lb' : 'kg',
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
      }),
  };
}

export function countersStep(units: UnitOfWork): ProvisioningStep {
  return {
    key: 'counters',
    run: (store: Store) =>
      units.run(store.id, async () => {
        await units.transaction
          .insert(storeCounters)
          .values([
            { storeId: store.id, key: 'order_number', value: FIRST_ORDER_NUMBER - 1 },
            { storeId: store.id, key: 'invoice_number', value: 0 },
          ])
          .onConflictDoNothing({ target: [storeCounters.storeId, storeCounters.key] });
      }),
  };
}
