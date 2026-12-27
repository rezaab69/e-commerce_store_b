// Launch readiness, the launch, and closing and reopening in the Admin API (API design §10.2; TEN-007
// to TEN-009), in the
// store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import {
  closeStore,
  getLaunchReadiness,
  launchStore,
  reopenStore,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { invariant, type Uuid } from '@sb/core';

import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { IdentityAccounts } from '../../identity/index.ts';
import { CloseStore, ReopenStore } from '../application/closing.ts';
import { LaunchStore } from '../application/launch.ts';
import { LaunchChecks } from '../application/launch-checks.ts';
import type { StoreView } from '../application/ports.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';
import type { TenancyUseCases } from '../application/use-cases.ts';
import { storeBody } from './tenancy.controller.ts';

/** Who asks: the interceptor lets only users through on these routes. */
function userOf({ actor }: StoreContext): Uuid {
  invariant(actor.kind === 'user', 'Only users reach the Admin API');
  return actor.userId;
}

@Controller()
export class LaunchController {
  readonly #checks: LaunchChecks;
  readonly #launch: LaunchStore;
  readonly #useCases: Pick<TenancyUseCases, 'getStore'>;
  readonly #accounts: Pick<IdentityAccounts, 'byIds'>;
  readonly #close: Pick<CloseStore, 'execute'>;
  readonly #reopen: Pick<ReopenStore, 'execute'>;

  constructor(
    @Inject(LaunchChecks) checks: LaunchChecks,
    @Inject(LaunchStore) launch: LaunchStore,
    @Inject(TENANCY_USE_CASES) useCases: Pick<TenancyUseCases, 'getStore'>,
    @Inject(IdentityAccounts) accounts: Pick<IdentityAccounts, 'byIds'>,
    @Inject(CloseStore) close: Pick<CloseStore, 'execute'>,
    @Inject(ReopenStore) reopen: Pick<ReopenStore, 'execute'>,
  ) {
    this.#close = close;
    this.#reopen = reopen;
    this.#checks = checks;
    this.#launch = launch;
    this.#useCases = useCases;
    this.#accounts = accounts;
  }

  @Endpoint(getLaunchReadiness)
  async readiness(
    @CurrentStore() context: StoreContext,
  ): Promise<RouteReplyBody<typeof getLaunchReadiness, 200>> {
    const userId = userOf(context);
    const store: StoreView = orProblem(await this.#useCases.getStore.execute(context.storeId));
    const checks = await this.#checks.run(store);
    return {
      isReady: checks.every(({ passed }) => passed),
      checks: [...checks],
      suggestions: [...(await this.#checks.suggestions(store))],
      isEmailVerified: (await this.#accounts.byIds([userId])).get(userId)?.emailVerified ?? false,
      launchedAt: store.launchedAt?.toISOString() ?? null,
    };
  }

  @Endpoint(launchStore)
  async launch(
    @CurrentStore() context: StoreContext,
  ): Promise<RouteReplyBody<typeof launchStore, 200>> {
    return storeBody(orProblem(await this.#launch.execute(context.storeId, userOf(context))));
  }

  @Endpoint(closeStore)
  async close(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { body }: RouteInput<typeof closeStore>,
  ): Promise<RouteReplyBody<typeof closeStore, 200>> {
    orProblem(await this.#close.execute(storeId, body.confirmation));
    return storeBody(orProblem(await this.#useCases.getStore.execute(storeId)));
  }

  @Endpoint(reopenStore)
  async reopen(
    @CurrentStore() { storeId }: StoreContext,
  ): Promise<RouteReplyBody<typeof reopenStore, 200>> {
    orProblem(await this.#reopen.execute(storeId));
    return storeBody(orProblem(await this.#useCases.getStore.execute(storeId)));
  }
}
