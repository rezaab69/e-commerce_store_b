// What tenancy counts for the plan's usage meters (P7.1.3; BIL-006), as the limits count it.
import type { Uuid } from '@sb/core';

import type { TenancyDependencies } from './ports.ts';

export class StoreUsageCounts {
  readonly #store: TenancyDependencies['store'];

  constructor(store: TenancyDependencies['store']) {
    this.#store = store;
  }

  /** Members, and open invitations, which hold a place. */
  staff(storeId: Uuid): Promise<number> {
    return this.#store.transaction(
      async ({ storeMembers, invitations }) =>
        (await storeMembers.count(storeId)) + (await invitations.countOpen(storeId)),
    );
  }

  /** The open stores of the store's organization. */
  stores(storeId: Uuid): Promise<number> {
    return this.#store.transaction(async ({ stores }) => {
      const store = await stores.find(storeId);
      return store === null ? 0 : (await stores.openIdsOf(store.organizationId)).length;
    });
  }
}
