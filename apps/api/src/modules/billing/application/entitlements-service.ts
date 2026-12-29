// `EntitlementsService` (system architecture §14): what a store's plan allows, checked at the
// point of use. Each process caches a store's entitlements for 60 s (system architecture §9);
// a writer of plans, subscriptions or overrides calls `invalidate`, which reaches every process.
// An override that expires is therefore applied up to 60 s longer.
import { Entitlements, type FeatureKey, type LimitKey } from '@sb/contracts';
import {
  type AppError,
  type Clock,
  InvariantError,
  invariant,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import { EVERY_KEY } from '../../../runtime/cache/cache-invalidation.ts';
import { ExpiringCache } from '../../../runtime/cache/expiring-cache.ts';
import {
  developmentPlan,
  effectiveEntitlements,
  featureNotIncluded,
  highestLimit,
  StoreEntitlements,
} from './store-entitlements.ts';
import { TRIAL_PLAN_CODE } from '../domain/trial.ts';
import type { BillingRepository } from './ports.ts';

/** The cache topic of entitlements; its keys are store ids. */
export const ENTITLEMENTS_TOPIC = 'billing.entitlements';

const TTL_MS = 60_000;

/** What the service needs of the invalidation bus. */
export interface Invalidation {
  subscribe(topic: string, handler: (key: string) => void): void;
  publish(topic: string, key: string): Promise<void>;
}

function parsePlan(entitlements: unknown, what: string): Entitlements {
  const parsed = Entitlements.safeParse(entitlements);
  if (!parsed.success) {
    throw new InvariantError(`The entitlements of ${what} do not fit the vocabulary`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}

export class EntitlementsService {
  readonly #repository: BillingRepository;
  readonly #clock: Clock;
  readonly #invalidation: Invalidation;
  readonly #stores: ExpiringCache<Uuid, StoreEntitlements>;
  readonly #trial: ExpiringCache<'trial', StoreEntitlements>;

  constructor(repository: BillingRepository, clock: Clock, invalidation: Invalidation) {
    this.#repository = repository;
    this.#clock = clock;
    this.#invalidation = invalidation;
    this.#stores = new ExpiringCache(clock, TTL_MS);
    this.#trial = new ExpiringCache(clock, TTL_MS);
    invalidation.subscribe(ENTITLEMENTS_TOPIC, (key) => {
      if (key === EVERY_KEY) {
        this.#stores.clear();
        this.#trial.clear();
      } else {
        // Verified boundary: the topic's keys are store ids.
        this.#stores.delete(key as Uuid);
      }
    });
  }

  /**
   * What the store may do.
   *
   * @throws {InvariantError} when the store has no subscription.
   */
  async forStore(storeId: Uuid): Promise<StoreEntitlements> {
    const found = (await this.forStores([storeId])).get(storeId);
    invariant(found !== undefined, `Store ${storeId} has no entitlements`);
    return found;
  }

  /** What each store may do, loading the stores not cached in one query. */
  forStores(storeIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, StoreEntitlements>> {
    return this.#stores.getMany(storeIds, async (missing) => {
      const stored = await this.#repository.entitlementsOf(missing);
      const now = this.#clock.now();
      return new Map(
        missing.map((storeId) => {
          const record = stored.get(storeId);
          invariant(record !== undefined, `Store ${storeId} has no subscription`);
          const own = parsePlan(record.plan, `the plan of store ${storeId}`);
          const plan = record.isDevelopment === true ? developmentPlan(own) : own;
          return [
            storeId,
            new StoreEntitlements(effectiveEntitlements(plan, record.overrides, now)),
          ];
        }),
      );
    });
  }

  async has(storeId: Uuid, key: FeatureKey): Promise<boolean> {
    return (await this.forStore(storeId)).has(key);
  }

  /** `plan_limit_exceeded` when the plan does not include the feature. */
  async assertFeature(storeId: Uuid, key: FeatureKey): Promise<Result<void, AppError>> {
    return (await this.has(storeId, key))
      ? ok(undefined)
      : { ok: false, error: featureNotIncluded(key) };
  }

  async limit(storeId: Uuid, key: LimitKey): Promise<number | null> {
    return (await this.forStore(storeId)).limit(key);
  }

  /** `plan_limit_exceeded` when the store would go beyond `key` from `used` by `adding`. */
  async assertWithinLimit(
    storeId: Uuid,
    key: LimitKey,
    used: number,
    adding = 1,
  ): Promise<Result<void, AppError>> {
    return (await this.forStore(storeId)).assertWithinLimit(key, used, adding);
  }

  /**
   * How many stores an organization may have (`stores.max`): the highest limit among its open
   * stores, or the trial plan's when it has none.
   */
  async organizationStoreLimit(openStoreIds: readonly Uuid[]): Promise<number | null> {
    if (openStoreIds.length === 0) return (await this.#trialEntitlements()).limit('stores.max');
    return highestLimit([...(await this.forStores(openStoreIds)).values()], 'stores.max');
  }

  /** Every process drops the store's cached entitlements, or everyone's without a store. */
  invalidate(storeId?: Uuid): Promise<void> {
    return this.#invalidation.publish(ENTITLEMENTS_TOPIC, storeId ?? EVERY_KEY);
  }

  #trialEntitlements(): Promise<StoreEntitlements> {
    return this.#trial.get('trial', async () => {
      const plan = await this.#repository.latestPlan(TRIAL_PLAN_CODE);
      invariant(plan !== null, `The plan catalog has no ${TRIAL_PLAN_CODE} plan for trials`);
      return new StoreEntitlements(parsePlan(plan.entitlements, `plan ${TRIAL_PLAN_CODE}`));
    });
  }
}
