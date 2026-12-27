// A store's status (TEN-006): it moves only along the lifecycle's transitions, and every change is
// announced. Billing (P7), platform operators (`pnpm platform`) and store closure use it; it has a
// file of its own so that the platform CLI, which Node.js runs directly, loads no NestJS module.
import { type AppError, appError, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import { type StoreStatus, type StoreSuspender, transitionStore } from '../domain/lifecycle.ts';
import type { Store, TenancyDependencies } from './ports.ts';

export class ChangeStoreStatus {
  readonly #deps: Pick<TenancyDependencies, 'store' | 'clock'>;

  constructor(deps: Pick<TenancyDependencies, 'store' | 'clock'>) {
    this.#deps = deps;
  }

  /** Announces `store.status_changed`. `by`: who suspends the store, when it is suspended. */
  execute(
    storeId: Uuid,
    to: StoreStatus,
    by: StoreSuspender = 'platform',
  ): Promise<Result<Store, AppError>> {
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ stores, events }) => {
      const found = await stores.find(storeId, { lock: true });
      if (found === null) return { ok: false, error: notFoundError('Store') };
      const change = transitionStore(found, to, now, by);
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
      if (found.status !== to) {
        await events.record({
          type: 'store.status_changed',
          store: updated,
          from: found.status,
          occurredAt: now,
        });
      }
      return ok(updated);
    });
  }
}
