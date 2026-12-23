// Launch readiness in the Admin API (API design §10.2; TEN-008), in the store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import { getLaunchReadiness, type RouteReplyBody } from '@sb/contracts';
import { invariant } from '@sb/core';

import { CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { LaunchChecks } from '../application/launch-checks.ts';
import { StoreDirectory } from '../infrastructure/store-directory.ts';

@Controller()
export class LaunchController {
  readonly #checks: LaunchChecks;
  readonly #stores: Pick<StoreDirectory, 'publicStore'>;

  constructor(
    @Inject(LaunchChecks) checks: LaunchChecks,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'publicStore'>,
  ) {
    this.#checks = checks;
    this.#stores = stores;
  }

  @Endpoint(getLaunchReadiness)
  async readiness(
    @CurrentStore() { storeId }: StoreContext,
  ): Promise<RouteReplyBody<typeof getLaunchReadiness, 200>> {
    const store = await this.#stores.publicStore(storeId);
    invariant(store !== null, `Store ${storeId} is not provisioned`);
    const checks = await this.#checks.run(store);
    return { isReady: checks.every(({ passed }) => passed), checks: [...checks] };
  }
}
