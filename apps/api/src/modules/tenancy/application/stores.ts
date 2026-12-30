// Stores (TEN-002, TEN-003, TEN-006; DOM-001): creating one registers it with its free address,
// makes its creator its owner and provisions its defaults. Who may open and change it follows
// from the roles of P1-WP4 (access.ts). Its status moves only along the lifecycle's transitions,
// and every change is announced.
import { DEVELOPMENT_STORES_MAX, type Permission } from '@sb/contracts';
import {
  type AppError,
  appError,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { planLimitExceeded } from '../../billing/index.ts';
import { handleIssues, normalizeHandle } from '../domain/handle.ts';
import type { StoreStatus } from '../domain/lifecycle.ts';
import { OWNER } from '../domain/staff.ts';
import { storeProfileIssues } from '../domain/store-profile.ts';
import { effectiveAccess } from './access.ts';
import { canManage, forbidden, LIST_LIMIT, ORGANIZATION_NOT_FOUND } from './organizations.ts';
import type {
  OrganizationRole,
  Store,
  StoreChanges,
  StoreView,
  TenancyDependencies,
  TenancyRepositories,
} from './ports.ts';

const STORE_NOT_FOUND = notFoundError('Store');

const HANDLE_TAKEN = appError('conflict', 'Another store already has this handle.', {
  meta: { field: 'handle' },
});

export interface CreateStoreInput {
  readonly name: string;
  readonly handle: string;
  readonly countryCode: string;
  readonly currencyCode: string;
  readonly timezone: string;
  readonly defaultLocale: string;
  /** For partners (ADR-027). */
  readonly isDevelopment?: boolean;
}

const PARTNERS_ONLY = appError('forbidden', 'Development stores are for partners.', {
  meta: { reason: 'not_a_partner' },
});

export const TOO_MANY_DEVELOPMENT_STORES = appError(
  'conflict',
  `A partner has at most ${String(DEVELOPMENT_STORES_MAX)} development stores open.`,
  { meta: { reason: 'development_stores' } },
);

export async function view(
  domains: TenancyRepositories['domains'],
  store: Store,
): Promise<StoreView> {
  const primaryDomain = (await domains.primaryHostnames([store.id])).get(store.id);
  invariant(primaryDomain !== undefined, `Store ${store.id} has no primary domain`);
  return { ...store, primaryDomain };
}

export class ProvisionStore {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /**
   * Runs every provisioning step for the store, then marks it provisioned and announces
   * `store.created`, once. Safe to run again: the steps are idempotent (P1.2.4).
   */
  async execute(storeId: Uuid): Promise<void> {
    const { store, provisioning, clock } = this.#deps;
    const found = await store.transaction(({ stores }) => stores.find(storeId));
    if (found === null) return;
    for (const step of provisioning) await step.run(found);
    const now = clock.now();
    await store.transaction(async ({ stores, events }) => {
      if (!(await stores.markProvisioned(storeId, now))) return;
      await events.record({
        type: 'store.created',
        store: { ...found, provisionedAt: now },
        occurredAt: now,
      });
    });
  }
}

export class CreateStore {
  readonly #deps: TenancyDependencies;
  readonly #provision: ProvisionStore;

  constructor(deps: TenancyDependencies, provision: ProvisionStore) {
    this.#deps = deps;
    this.#provision = provision;
  }

  async execute(
    userId: Uuid,
    organizationId: Uuid,
    input: CreateStoreInput,
  ): Promise<Result<StoreView, AppError>> {
    const { store, clock, ids, cellId } = this.#deps;
    const handle = normalizeHandle(input.handle);
    const name = input.name.trim();
    const isDevelopment = input.isDevelopment === true;
    const issues = [...handleIssues(handle), ...storeProfileIssues({ ...input, name })];
    const now = clock.now();
    const id = ids.next();
    // Read before the transaction, which holds no connection while the cache loads (TEN-003).
    const storeLimit = await this.#deps.entitlements.organizationStoreLimit(
      await store.transaction(({ stores }) => stores.openIdsOf(organizationId)),
    );
    const created = await store.transaction(
      async ({
        organizations,
        members,
        partners,
        stores,
        domains,
        billing,
        roles,
        storeMembers,
        audit,
      }): Promise<Result<Store, AppError>> => {
        const role = await members.roleOf(organizationId, userId);
        if (role === null) return { ok: false, error: ORGANIZATION_NOT_FOUND };
        if (!canManage(role)) return { ok: false, error: forbidden('create stores') };
        if (issues.length > 0) return { ok: false, error: validationError(issues) };
        // One creation at a time per organization, so concurrent ones cannot pass the limit.
        await organizations.lock(organizationId);
        if (isDevelopment) {
          if ((await partners.find(organizationId)) === null) {
            return { ok: false, error: PARTNERS_ONLY };
          }
          if ((await stores.countDevelopment(organizationId)) >= DEVELOPMENT_STORES_MAX) {
            return { ok: false, error: TOO_MANY_DEVELOPMENT_STORES };
          }
        } else {
          const open = await stores.openIdsOf(organizationId);
          if (storeLimit !== null && open.length >= storeLimit) {
            return { ok: false, error: planLimitExceeded('stores.max', storeLimit) };
          }
        }
        const record: Store = {
          id,
          organizationId,
          handle,
          name,
          status: 'trial',
          countryCode: input.countryCode,
          currencyCode: input.currencyCode,
          timezone: input.timezone,
          defaultLocale: input.defaultLocale,
          provisionedAt: null,
          launchedAt: null,
          closedAt: null,
          suspendedBy: null,
          statusChangedAt: now,
          createdAt: now,
          isDevelopment,
        };
        if ((await stores.insert({ ...record, cellId, now })) === 'handle_taken') {
          return { ok: false, error: HANDLE_TAKEN };
        }
        await domains.registerPlatform(id, handle, now);
        // Every store starts trialing (BIL-002), in the transaction that creates it.
        await billing.startTrial(record, now);
        // The creator is the store's first owner (P1-WP4), whatever their organization role.
        const owner = (await roles.listShared()).find((role) => role.key === OWNER);
        invariant(owner !== undefined, 'The Owner role is not seeded');
        await storeMembers.addIfAbsent({ storeId: id, userId, roleId: owner.id, now });
        await audit.record({
          action: 'store.created',
          userId,
          organizationId,
          storeId: id,
          resourceId: id,
          summary: { handle },
          occurredAt: now,
        });
        return ok(record);
      },
    );
    if (!created.ok) return created;
    // Committed first: provisioning runs in the store's own tenant transactions.
    await this.#provision.execute(id);
    return store.transaction(async ({ stores, domains }) => {
      const provisioned = await stores.find(id);
      invariant(provisioned !== null, `Store ${id} vanished after it was created`);
      return ok(await view(domains, provisioned));
    });
  }
}

export class ListStores {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  execute(userId: Uuid): Promise<readonly StoreView[]> {
    return this.#deps.store.transaction(async ({ stores, domains }) => {
      const found = (await stores.listForUser(userId, LIST_LIMIT)).map(({ store }) => store);
      const hostnames = await domains.primaryHostnames(found.map((store) => store.id));
      return found.map((store) => {
        const primaryDomain = hostnames.get(store.id);
        invariant(primaryDomain !== undefined, `Store ${store.id} has no primary domain`);
        return { ...store, primaryDomain };
      });
    });
  }
}

/** A user's access to a store, as the tenant interceptor puts it in the store context. */
export interface StoreAccessGrant {
  readonly storeId: Uuid;
  readonly organizationRole: OrganizationRole | null;
  readonly storeRoleId: Uuid | null;
  readonly status: StoreStatus;
  /** Its organization requires a second factor of everybody. */
  readonly mfaRequired: boolean;
  readonly permissions: ReadonlySet<Permission>;
}

export class ResolveStoreAccess {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /**
   * How the user may act on the store, for the tenant interceptor (P1.3.1, P1.4.2); `null` when
   * the store does not exist or the user cannot enter it, which the API answers alike with 404.
   */
  execute(userId: Uuid, storeId: Uuid): Promise<StoreAccessGrant | null> {
    return this.#deps.store.transaction(async ({ members, roles }) => {
      const membership = await members.membershipIn(storeId, userId);
      if (membership === null) return null;
      const { organizationRole, storeRole } = membership;
      const access = effectiveAccess(organizationRole, storeRole, await roles.listShared());
      if (access === null) return null;
      return {
        storeId,
        organizationRole,
        storeRoleId: storeRole?.id ?? null,
        status: membership.storeStatus,
        mfaRequired: membership.mfaRequired,
        permissions: new Set(access.permissions),
      };
    });
  }
}

/**
 * The store routes below run behind the tenant interceptor, which has admitted the caller to the
 * store and checked the route's permission (P1.3.1, P1.4.2). A store can still vanish in between;
 * it is then `not_found`.
 */
export class GetStore {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  execute(storeId: Uuid): Promise<Result<StoreView, AppError>> {
    return this.#deps.store.transaction(async ({ stores, domains }) => {
      const found = await stores.find(storeId);
      if (found === null) return { ok: false, error: STORE_NOT_FOUND };
      return ok(await view(domains, found));
    });
  }
}

export class UpdateStore {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** Behind the `store:manage` permission, which the tenant interceptor checks. */
  async execute(storeId: Uuid, input: StoreChanges): Promise<Result<StoreView, AppError>> {
    const changes: StoreChanges = {
      ...input,
      ...(input.name === undefined ? {} : { name: input.name.trim() }),
    };
    const issues = storeProfileIssues(changes);
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ stores, domains, events }) => {
      const found = await stores.find(storeId);
      if (found === null) return { ok: false, error: STORE_NOT_FOUND };
      if (issues.length > 0) return { ok: false, error: validationError(issues) };
      await stores.update(storeId, changes, now);
      // The name and time zone are general settings too, whose version covers them.
      if (changes.name !== undefined || changes.timezone !== undefined) {
        await this.#deps.settings().touch(now);
      }
      const updated = await stores.find(storeId);
      if (updated === null) return { ok: false, error: STORE_NOT_FOUND };
      // Shoppers see the store's name, zone and language: its pages are cached under its tag.
      if (Object.values(changes).some((value) => value !== undefined)) {
        await events.record({ type: 'store.updated', store: updated, occurredAt: now });
      }
      return ok(await view(domains, updated));
    });
  }
}
