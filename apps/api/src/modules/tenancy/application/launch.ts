// Launching a store (TEN-007, TEN-008; P5.9.4): once every check passes and whoever launches it has
// verified their email address (security §4, T15), the launch is recorded and the storefront's
// password is off. A second launch changes nothing.
import {
  type AppError,
  appError,
  err,
  type FieldIssue,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import type { LaunchChecks } from './launch-checks.ts';
import type { StoreView, TenancyDependencies } from './ports.ts';
import { view } from './stores.ts';

const MESSAGES: Readonly<Record<string, string>> = {
  products: 'Activate a product.',
  payments: 'Turn on a payment method.',
  shipping: 'Add a shipping rate for your own country.',
  policies: 'Write every policy.',
};

const NEVER_LAUNCHES = appError('conflict', 'A development store cannot be launched.', {
  meta: { reason: 'development_store' },
});

export class LaunchStore {
  readonly #deps: Pick<TenancyDependencies, 'clock' | 'settings' | 'store' | 'accounts'>;
  readonly #checks: Pick<LaunchChecks, 'run'>;

  constructor(
    deps: Pick<TenancyDependencies, 'clock' | 'settings' | 'store' | 'accounts'>,
    checks: Pick<LaunchChecks, 'run'>,
  ) {
    this.#deps = deps;
    this.#checks = checks;
  }

  async execute(storeId: Uuid, userId: Uuid): Promise<Result<StoreView, AppError>> {
    const { store, accounts, settings, clock } = this.#deps;
    // Accounts are the identity module's: read before the store's own changes begin.
    const isVerified = (await accounts.byIds([userId])).get(userId)?.emailVerified ?? false;
    return store.transaction(async ({ stores, domains, events }) => {
      const found = await stores.find(storeId);
      if (found === null) return err(notFoundError('Store'));
      if (found.launchedAt !== null) return ok(await view(domains, found));
      if (found.isDevelopment) return err(NEVER_LAUNCHES);
      const missing = (await this.#checks.run(found)).filter(({ passed }) => !passed);
      const issues: FieldIssue[] = [
        ...missing.map(({ check }) => ({
          path: check,
          code: 'not_ready',
          message: MESSAGES[check] ?? 'Not ready.',
        })),
        ...(isVerified
          ? []
          : [{ path: 'email', code: 'not_verified', message: 'Verify your email address.' }]),
      ];
      if (issues.length > 0) {
        return err(appError('conflict', 'The store is not ready to launch.', { issues }));
      }
      const now = clock.now();
      // Of two at once, one records it.
      if (await stores.markLaunched(storeId, now)) {
        await settings().openStorefront(now);
        await events.record({ type: 'store.updated', store: found, occurredAt: now });
      }
      const launched = await stores.find(storeId);
      return ok(await view(domains, launched ?? found));
    });
  }
}
