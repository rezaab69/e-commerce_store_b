// The caller's account, organizations and stores with what they may do in each (`GET /me`;
// P1.4.5), so the admin can shape its navigation (UX §3): their permissions, what each store's
// plan allows, and the feature flags (P1.7.4).
import type { Entitlements } from '@sb/contracts';
import { invariant, type Uuid } from '@sb/core';

import { type EffectiveAccess, effectiveAccess } from './access.ts';
import { LIST_LIMIT, type OrganizationWithRole } from './organizations.ts';
import type { Store, TenancyDependencies } from './ports.ts';

type Flags = Readonly<Record<string, boolean>>;

export interface MeView {
  readonly organizations: readonly OrganizationWithRole[];
  readonly stores: readonly (EffectiveAccess & {
    readonly store: Store;
    /** Its organization requires a second factor of everybody. */
    readonly mfaRequired: boolean;
    readonly entitlements: Entitlements;
    readonly flags: Flags;
  })[];
  /** The flags outside every store. */
  readonly flags: Flags;
}

export class GetMe {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  async execute(userId: Uuid): Promise<MeView> {
    const { store, entitlements, flags } = this.#deps;
    const found = await store.transaction(async ({ organizations, stores, roles }) => {
      const shared = await roles.listShared();
      const accessible = await stores.listForUser(userId, LIST_LIMIT);
      return {
        organizations: await organizations.listForUser(userId, LIST_LIMIT),
        stores: accessible.flatMap((row) => {
          const access = effectiveAccess(row.organizationRole, row.storeRole, shared);
          return access === null
            ? []
            : [{ ...access, store: row.store, mfaRequired: row.mfaRequired }];
        }),
      };
    });
    // After the transaction: entitlements and flags come from caches that may query on a miss.
    const allowed = await entitlements.forStores(found.stores.map(({ store: { id } }) => id));
    const storeFlags = await Promise.all(
      found.stores.map(({ store: { id } }) => flags.evaluateAll({ storeId: id, userId })),
    );
    return {
      organizations: found.organizations,
      stores: found.stores.map((row, index) => {
        const values = allowed.get(row.store.id)?.values;
        invariant(values !== undefined, `Store ${row.store.id} has no entitlements`);
        return { ...row, entitlements: values, flags: storeFlags[index] ?? {} };
      }),
      flags: await flags.evaluateAll({ userId }),
    };
  }
}
