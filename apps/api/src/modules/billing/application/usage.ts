// How much of its plan a store uses (P7.1.3; BIL-006). What is counted belongs to modules above
// billing: each registers its counter when the application starts, as with `LaunchChecks`. A counter
// runs in the store's open unit of work.
import {
  type Entitlements,
  METERED_LIMITS,
  type MeteredLimit,
  type UsageLevel,
  usageLevelOf,
} from '@sb/contracts';
import { invariant, type Uuid } from '@sb/core';

import type { EntitlementsService } from './entitlements-service.ts';

export interface UsageMeter {
  readonly entitlement: MeteredLimit;
  readonly used: number;
  readonly limit: number | null;
  readonly level: UsageLevel;
}

type Counter = (storeId: Uuid) => Promise<number>;

export class UsageMeters {
  readonly #counters = new Map<MeteredLimit, Counter>();
  readonly #entitlements: Pick<EntitlementsService, 'limit'>;

  constructor(entitlements: Pick<EntitlementsService, 'limit'>) {
    this.#entitlements = entitlements;
  }

  register(entitlement: MeteredLimit, count: Counter): void {
    invariant(!this.#counters.has(entitlement), `Two counters measure ${entitlement}`);
    this.#counters.set(entitlement, count);
  }

  /** The limits of `plan` that the store is over; overrides of the store aside. */
  async over(storeId: Uuid, plan: Entitlements): Promise<readonly MeteredLimit[]> {
    const meters = await this.read(storeId);
    return meters
      .filter(({ entitlement, used }) => {
        const limit = plan[entitlement];
        return limit !== null && used > limit;
      })
      .map(({ entitlement }) => entitlement);
  }

  /** Every meter, in the contract's order. */
  async read(storeId: Uuid): Promise<readonly UsageMeter[]> {
    const meters: UsageMeter[] = [];
    // One after the other: a unit of work is one connection, which runs one query at a time.
    for (const entitlement of METERED_LIMITS) {
      const count = this.#counters.get(entitlement);
      invariant(count !== undefined, `No module counts ${entitlement}`);
      const used = await count(storeId);
      const limit = await this.#entitlements.limit(storeId, entitlement);
      meters.push({ entitlement, used, limit, level: usageLevelOf(used, limit) });
    }
    return meters;
  }
}
