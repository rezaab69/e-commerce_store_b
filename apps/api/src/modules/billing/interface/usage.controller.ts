// How much of its plan a store uses (P7.1.3), for anyone in the store: the warnings are shown
// where something is added, not only to who pays.
import { Controller, Inject } from '@nestjs/common';
import { getUsage, type RouteReplyBody } from '@sb/contracts';

import { CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { UsageMeters } from '../application/usage.ts';

@Controller()
export class UsageController {
  readonly #meters: UsageMeters;

  constructor(@Inject(UsageMeters) meters: UsageMeters) {
    this.#meters = meters;
  }

  @Endpoint(getUsage)
  async usage(@CurrentStore() store: StoreContext): Promise<RouteReplyBody<typeof getUsage, 200>> {
    return { meters: [...(await this.#meters.read(store.storeId))] };
  }
}
