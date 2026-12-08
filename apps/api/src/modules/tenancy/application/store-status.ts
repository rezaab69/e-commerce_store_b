// A store's status (TEN-006): it moves only along the lifecycle's transitions, and every change is
// announced. Billing (P7), platform operators (`pnpm platform`) and store closure use it; it has a
// file of its own so that the platform CLI, which Node.js runs directly, loads no NestJS module.
import { type AppError, appError, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import { type StoreStatus, transitionStore } from '../domain/lifecycle.ts';
import type { Store, TenancyDependencies } from './ports.ts';

export class ChangeStoreStatus {
  readonly #deps: Pick<TenancyDependencies, 'store' | 'clock'>;

  constructor(deps: Pick<TenancyDependencies, 'store' | 'clock'>) {
    this.#deps = deps;
  }

  /** For billing (P7), platform staff and store closure; announces `store.status_changed`. */
  execute(storeId: Uuid, to: StoreStatus): Promise<Result<Store, AppError>> {
    const now = this.#deps.clock.now();
    return this.#deps.store.transaction(async ({ stores, events }) => {
      const found = await stores.find(storeId);
      if (found === null) return { ok: false, error: notFoundError('Store') };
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
