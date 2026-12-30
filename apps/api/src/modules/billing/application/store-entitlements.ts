// What a store may do (product vision §9; BIL-001): its plan's entitlements, with the platform's
// unexpired overrides for the store applied key by key. Code asks for a feature or a limit by its
// key, never for a plan's name (engineering standards §4.2). It lives here, not in `domain/`,
// because the vocabulary is a contract (@sb/contracts).
import {
  type EntitlementKey,
  type Entitlements,
  entitlementValueSchema,
  type FeatureKey,
  isEntitlementKey,
  type LimitKey,
} from '@sb/contracts';
import { type AppError, appError, invariant, ok, type Result } from '@sb/core';

/** An override as stored: its key and value are checked here, when it is applied. */
export interface StoredOverride {
  readonly key: string;
  readonly value: unknown;
  /** Null: until removed. */
  readonly expiresAt: Date | null;
}

/**
 * A partner's development store is on the trial's plan and has the API beside it: apps, tokens and
 * webhooks are what it is for, and themes are submitted with a token of it (ADR-027, ADR-028).
 */
export const developmentPlan = (plan: Entitlements): Entitlements => ({
  ...plan,
  'api.access': true,
});

/**
 * The plan's entitlements with each override that has not expired. An override whose key or value
 * does not fit the vocabulary is ignored: the plan's value stands.
 */
export function effectiveEntitlements(
  plan: Entitlements,
  overrides: readonly StoredOverride[],
  now: Date,
): Entitlements {
  const result: Record<EntitlementKey, unknown> = { ...plan };
  for (const { key, value, expiresAt } of overrides) {
    if (expiresAt !== null && expiresAt.getTime() <= now.getTime()) continue;
    if (!isEntitlementKey(key) || !entitlementValueSchema(key).safeParse(value).success) continue;
    result[key] = value;
  }
  // Verified boundary: every key started from the plan, and each override was checked against
  // the schema of its key.
  return result as Entitlements;
}

/** The answer when a store would go beyond what its plan allows (API design §7). */
export function planLimitExceeded(key: LimitKey, limit: number): AppError {
  return appError(
    'plan_limit_exceeded',
    `The store's plan allows ${String(limit)} at most (${key}).`,
    { meta: { entitlement: key, limit } },
  );
}

/** The answer when the plan does not include a feature. */
export function featureNotIncluded(key: FeatureKey): AppError {
  return appError('plan_limit_exceeded', `The store's plan does not include this (${key}).`, {
    meta: { entitlement: key },
  });
}

export class StoreEntitlements {
  readonly values: Entitlements;

  constructor(values: Entitlements) {
    this.values = Object.freeze({ ...values });
  }

  /** Whether the store may use the feature. */
  has(key: FeatureKey): boolean {
    return this.values[key];
  }

  /** How many the store may have; null when unlimited. */
  limit(key: LimitKey): number | null {
    return this.values[key];
  }

  /**
   * Whether the store may go from `used` to `used + adding`; `plan_limit_exceeded` otherwise.
   *
   * @throws {InvariantError} when `used` or `adding` is not a count.
   */
  assertWithinLimit(key: LimitKey, used: number, adding = 1): Result<void, AppError> {
    invariant(Number.isSafeInteger(used) && used >= 0, `Usage of ${key} must be a count`);
    invariant(Number.isSafeInteger(adding) && adding >= 0, `Growth of ${key} must be a count`);
    const limit = this.limit(key);
    if (limit === null || used + adding <= limit) return ok(undefined);
    return { ok: false, error: planLimitExceeded(key, limit) };
  }
}

/**
 * The most generous limit among several stores' entitlements: null (unlimited) when any of them
 * is unlimited.
 *
 * @throws {InvariantError} without any store.
 */
export function highestLimit(stores: readonly StoreEntitlements[], key: LimitKey): number | null {
  invariant(stores.length > 0, `The highest ${key} needs at least one store`);
  let highest = 0;
  for (const store of stores) {
    const limit = store.limit(key);
    if (limit === null) return null;
    highest = Math.max(highest, limit);
  }
  return highest;
}
