// Stores (TEN-002, TEN-003, TEN-006; DOM-001): creating one registers it with its free address
// and provisions its defaults; members of its organization see it; owners and admins change it.
// Its status moves only along the lifecycle's transitions, and every change is announced.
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

import { handleIssues, normalizeHandle } from '../domain/handle.ts';
import { type StoreStatus, transitionStore } from '../domain/lifecycle.ts';
import { storeProfileIssues } from '../domain/store-profile.ts';
import { canManage, forbidden, LIST_LIMIT, ORGANIZATION_NOT_FOUND } from './organizations.ts';
import type {
  Store,
  StoreChanges,
  StoreMembership,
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
}

async function view(domains: TenancyRepositories['domains'], store: Store): Promise<StoreView> {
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
    const issues = [...handleIssues(handle), ...storeProfileIssues({ ...input, name })];
    const now = clock.now();
    const id = ids.next();
    const created = await store.transaction(
      async ({ members, stores, domains }): Promise<Result<Store, AppError>> => {
        const role = await members.roleOf(organizationId, userId);
        if (role === null) return { ok: false, error: ORGANIZATION_NOT_FOUND };
        if (!canManage(role)) return { ok: false, error: forbidden('create stores') };
        if (issues.length > 0) return { ok: false, error: validationError(issues) };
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
          statusChangedAt: now,
          createdAt: now,
        };
        if ((await stores.insert({ ...record, cellId, now })) === 'handle_taken') {
          return { ok: false, error: HANDLE_TAKEN };
        }
        await domains.registerPlatform(id, handle, now);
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
      const found = await stores.listForUser(userId, LIST_LIMIT);
      const hostnames = await domains.primaryHostnames(found.map((store) => store.id));
      return found.map((store) => {
        const primaryDomain = hostnames.get(store.id);
        invariant(primaryDomain !== undefined, `Store ${store.id} has no primary domain`);
        return { ...store, primaryDomain };
      });
    });
  }
}

export class ResolveStoreAccess {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /**
   * How the user may enter the store, for the tenant interceptor (P1.3.1); `null` when the store
   * does not exist or the user is not a member of it, which the API answers alike with 404.
   */
  execute(userId: Uuid, storeId: Uuid): Promise<StoreMembership | null> {
    return this.#deps.store.transaction(({ members }) => members.accessTo(storeId, userId));
  }
}

/**
 * The store routes below run behind the tenant interceptor, which has admitted the caller as a
 * member of the store (P1.3.1). A store can still vanish in between; it is then `not_found`.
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

  /** Owners and admins of the store's organization only, until permissions arrive (P1.4.2). */
  async execute(
    member: Pick<StoreMembership, 'storeId' | 'organizationRole'>,
    input: StoreChanges,
  ): Promise<Result<StoreView, AppError>> {
    const { storeId, organizationRole } = member;
    if (organizationRole === null || !canManage(organizationRole)) {
      return { ok: false, error: forbidden('change its stores') };
    }
    const changes: StoreChanges = {
      ...input,
      ...(input.name === undefined ? {} : { name: input.name.trim() }),
    };
    const issues = storeProfileIssues(changes);
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ stores, domains }) => {
      const found = await stores.find(storeId);
      if (found === null) return { ok: false, error: STORE_NOT_FOUND };
      if (issues.length > 0) return { ok: false, error: validationError(issues) };
      await stores.update(storeId, changes, now);
      const updated = await stores.find(storeId);
      if (updated === null) return { ok: false, error: STORE_NOT_FOUND };
      return ok(await view(domains, updated));
    });
  }
}

export class ChangeStoreStatus {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** For billing (P7), platform staff and store closure; announces `store.status_changed`. */
  execute(storeId: Uuid, to: StoreStatus): Promise<Result<Store, AppError>> {
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ stores, events }) => {
      const found = await stores.find(storeId);
      if (found === null) return { ok: false, error: STORE_NOT_FOUND };
      const change = transitionStore(found, to, now);
      if (!change.ok) {
        return {
          ok: false,
          error: appError('conflict', `A ${found.status} store cannot become ${to}.`, {
            meta: { from: found.status, to, reason: change.error },
          }),
        };
      }
      await stores.setLifecycle(storeId, change.value);
      const updated: Store = { ...found, ...change.value };
      await events.record({
        type: 'store.status_changed',
        store: updated,
        from: found.status,
        occurredAt: now,
      });
      return ok(updated);
    });
  }
}
