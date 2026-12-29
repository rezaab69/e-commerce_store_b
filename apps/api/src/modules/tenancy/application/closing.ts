// The end of a store, and its return (P7-WP3; BIL-005, TEN-006, TEN-009): the store follows its
// subscription, an owner closes it and may reopen it for 30 days. What was suspended by the
// platform's staff stays so whatever is paid, closed or reopened.
import { DEVELOPMENT_STORES_MAX } from '@sb/contracts';
import {
  type AppError,
  appError,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type { StoreStatus } from '../domain/lifecycle.ts';
import { planLimitExceeded } from '../../billing/index.ts';
import type { Store, StoreEntitlementsReader, TenancyDependencies } from './ports.ts';
import { TOO_MANY_DEVELOPMENT_STORES } from './stores.ts';
import { ChangeStoreStatus } from './store-status.ts';

type Subscribed = 'trialing' | 'active' | 'past_due' | 'canceled';

/** What the billing module knows of a store's subscription, through its public interface. */
export interface StoreSubscriptions {
  /** `null` for a store without a subscription. */
  statusOf(storeId: Uuid): Promise<Subscribed | null>;
  /** Asks for no more payments; `conflict` while the bank takes one. */
  stop(storeId: Uuid): Promise<Result<void, AppError>>;
}

export type ClosingDependencies = Pick<TenancyDependencies, 'store' | 'clock'> & {
  readonly subscriptions: StoreSubscriptions;
  readonly entitlements: Pick<StoreEntitlementsReader, 'organizationStoreLimit'>;
};

/** The status a subscription asks for; `null` when the store is as it should be. */
export function statusFollowing(
  { status, suspendedBy }: Pick<Store, 'status' | 'suspendedBy'>,
  subscription: Subscribed,
): StoreStatus | null {
  if (status === 'closed' || suspendedBy === 'platform') return null;
  switch (subscription) {
    case 'trialing':
      return status === 'past_due' || status === 'suspended' ? 'active' : null;
    case 'active':
      return status === 'active' ? null : 'active';
    case 'past_due':
      return status === 'trial' || status === 'active' ? 'past_due' : null;
    case 'canceled':
      return status === 'suspended' ? null : 'suspended';
  }
}

/** Moves a store to where its subscription puts it, as it stands now and not as an event told. */
export class FollowSubscription {
  readonly #deps: ClosingDependencies;
  readonly #change: ChangeStoreStatus;

  constructor(deps: ClosingDependencies) {
    this.#deps = deps;
    this.#change = new ChangeStoreStatus(deps);
  }

  async execute(storeId: Uuid): Promise<void> {
    const store = await this.#deps.store.transaction(({ stores }) =>
      stores.find(storeId, { lock: true }),
    );
    const subscription = await this.#deps.subscriptions.statusOf(storeId);
    if (store === null || subscription === null) return;
    const to = statusFollowing(store, subscription);
    if (to === null) return;
    const changed = await this.#change.execute(storeId, to, 'billing');
    if (!changed.ok) throw new Error(changed.error.message);
  }
}

/** Both run in the unit of work of a request, whose transaction every step joins. */
export class CloseStore {
  readonly #deps: ClosingDependencies;
  readonly #change: ChangeStoreStatus;

  constructor(deps: ClosingDependencies) {
    this.#deps = deps;
    this.#change = new ChangeStoreStatus(deps);
  }

  /** `confirmation` is the store's handle, typed by the owner. */
  async execute(storeId: Uuid, confirmation: string): Promise<Result<Store, AppError>> {
    const { store, subscriptions } = this.#deps;
    const found = await store.transaction(({ stores }) => stores.find(storeId, { lock: true }));
    if (found === null) return { ok: false, error: notFoundError('Store') };
    if (confirmation.trim().toLowerCase() !== found.handle.toLowerCase()) {
      return {
        ok: false,
        error: validationError([
          { path: 'confirmation', code: 'mismatch', message: 'Type the handle of the store.' },
        ]),
      };
    }
    const changed = await this.#change.execute(storeId, 'closed');
    if (!changed.ok) return changed;
    const stopped = await subscriptions.stop(storeId);
    return stopped.ok ? changed : stopped;
  }
}

export class ReopenStore {
  readonly #deps: ClosingDependencies;
  readonly #change: ChangeStoreStatus;
  readonly #follow: FollowSubscription;

  constructor(deps: ClosingDependencies) {
    this.#deps = deps;
    this.#change = new ChangeStoreStatus(deps);
    this.#follow = new FollowSubscription(deps);
  }

  /** To where it was: suspended when staff had stopped it, or when it is not paid for. */
  async execute(storeId: Uuid): Promise<Result<Store, AppError>> {
    const find = () => this.#deps.store.transaction(({ stores }) => stores.find(storeId));
    const found = await find();
    if (found === null) return { ok: false, error: notFoundError('Store') };
    if (found.status !== 'closed') {
      return { ok: false, error: appError('conflict', 'The store is not closed.') };
    }
    // It counts again: closing one store to open another does not allow both.
    const refused = await this.#oneTooMany(found);
    if (refused !== null) return { ok: false, error: refused };
    const to = found.suspendedBy === 'platform' ? 'suspended' : 'active';
    const changed = await this.#change.execute(storeId, to);
    if (!changed.ok) return changed;
    await this.#follow.execute(storeId);
    const reopened = await find();
    return reopened === null ? { ok: false, error: notFoundError('Store') } : ok(reopened);
  }

  async #oneTooMany({ id, isDevelopment, organizationId }: Store): Promise<AppError | null> {
    const { open, development } = await this.#deps.store.transaction(
      async ({ organizations, stores }) => {
        await organizations.lock(organizationId);
        return {
          open: await stores.openIdsOf(organizationId),
          development: await stores.countDevelopment(organizationId),
        };
      },
    );
    if (isDevelopment) {
      return development >= DEVELOPMENT_STORES_MAX ? TOO_MANY_DEVELOPMENT_STORES : null;
    }
    const limit = await this.#deps.entitlements.organizationStoreLimit([...open, id]);
    return limit !== null && open.length >= limit ? planLimitExceeded('stores.max', limit) : null;
  }
}

/** What platform staff do to a store (PLT-003), each in the open unit of work of the store. */
export class StaffStoreActions {
  readonly #deps: ClosingDependencies;
  readonly #change: ChangeStoreStatus;
  readonly #follow: FollowSubscription;

  constructor(deps: ClosingDependencies) {
    this.#deps = deps;
    this.#change = new ChangeStoreStatus(deps);
    this.#follow = new FollowSubscription(deps);
  }

  /** Also a store that stopped for want of a payment: then a payment does not bring it back. */
  suspend(storeId: Uuid): Promise<Result<Store, AppError>> {
    return this.#change.execute(storeId, 'suspended', 'platform');
  }

  /** To where its subscription puts it: a store nobody pays for stays stopped, for that reason. */
  async reinstate(storeId: Uuid): Promise<Result<Store, AppError>> {
    const find = () =>
      this.#deps.store.transaction(({ stores }) => stores.find(storeId, { lock: true }));
    const found = await find();
    if (found === null) return { ok: false, error: notFoundError('Store') };
    if (found.status !== 'suspended' || found.suspendedBy !== 'platform') {
      return {
        ok: false,
        error: appError('conflict', 'The store is not suspended by the platform.', {
          meta: { status: found.status },
        }),
      };
    }
    const changed = await this.#change.execute(storeId, 'active');
    if (!changed.ok) return changed;
    await this.#follow.execute(storeId);
    const now = await find();
    return now === null ? { ok: false, error: notFoundError('Store') } : { ok: true, value: now };
  }

  /** As the owner's closing does, without asking for the handle. */
  async close(storeId: Uuid): Promise<Result<Store, AppError>> {
    const changed = await this.#change.execute(storeId, 'closed');
    if (!changed.ok) return changed;
    const stopped = await this.#deps.subscriptions.stop(storeId);
    return stopped.ok ? changed : stopped;
  }
}
