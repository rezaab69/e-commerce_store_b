// The caller's account, organizations and stores with what they may do in each (`GET /me`;
// P1.4.5), so the admin can shape its navigation (UX §3): their permissions, what each store's
// plan allows, and the feature flags (P1.7.4).
import type { Entitlements } from '@sb/contracts';
import { invariant, type Uuid } from '@sb/core';

import { type AgreementKey, pendingAgreements } from './pending-agreements.ts';
import { type EffectiveAccess, effectiveAccess } from './access.ts';
import { LIST_LIMIT, type OrganizationWithRole } from './organizations.ts';
import type { Store, TenancyDependencies } from './ports.ts';
import { SUPPORT_PERMISSIONS } from './support-visit.ts';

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
  /** The legal documents they have still to accept. */
  readonly agreements: readonly AgreementKey[];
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
    const found = await store.transaction(async ({ agreements, organizations, stores, roles }) => {
      const shared = await roles.listShared();
      const accessible = await stores.listForUser(userId, LIST_LIMIT);
      const theirs = await organizations.listForUser(userId, LIST_LIMIT);
      const owned = theirs.filter(({ role }) => role === 'owner').map(({ id }) => id);
      return {
        organizations: theirs,
        agreements: pendingAgreements(owned, await agreements.listAccepted(userId, owned)),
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
      agreements: found.agreements,
      stores: found.stores.map((row, index) => {
        const values = allowed.get(row.store.id)?.values;
        invariant(values !== undefined, `Store ${row.store.id} has no entitlements`);
        return { ...row, entitlements: values, flags: storeFlags[index] ?? {} };
      }),
      flags: await flags.evaluateAll({ userId }),
    };
  }

  /**
   * What a visit of platform staff opens (PLT-002): the one store, as its merchant sees it, flags
   * included, with what a visit may do there. Null when the store is gone.
   */
  async visit(storeId: Uuid): Promise<MeView | null> {
    const { store, entitlements, flags } = this.#deps;
    const found = await store.transaction(async ({ stores, roles }) => {
      const visited = await stores.find(storeId);
      const role = (await roles.listShared()).find(({ key }) => key === 'admin');
      return visited === null || role === undefined ? null : { visited, role };
    });
    const allowed = (await entitlements.forStores([storeId])).get(storeId);
    if (found === null || allowed === undefined) return null;
    return {
      organizations: [],
      agreements: [],
      stores: [
        {
          store: found.visited,
          role: found.role,
          permissions: SUPPORT_PERMISSIONS,
          mfaRequired: false,
          entitlements: allowed.values,
          flags: await flags.evaluateAll({ storeId }),
        },
      ],
      flags: await flags.evaluateAll({}),
    };
  }
}
