// `FeatureFlags` (system architecture §13): the port through which code asks whether a flag is on.
// Its adapter evaluates through the OpenFeature API with the platform's database-backed provider,
// so another flag service can replace the provider without touching callers.
import type { Uuid } from '@sb/core';

/**
 * The cache topic of platform staff; its keys are user ids. A writer of `platform_staff` (the
 * platform CLI, P1-WP9) publishes it, so that staff-only flags follow at once.
 */
export const STAFF_TOPIC = 'platform.staff';

/** What a flag is evaluated for: the store, when there is one, and the signed-in user. */
export interface FlagContext {
  readonly storeId?: Uuid;
  readonly userId?: Uuid;
}

export interface FeatureFlags {
  /** Whether the flag is on in the context; an unknown flag is off. */
  isEnabled(key: string, context: FlagContext): Promise<boolean>;
  /** Every flag the platform defines, on or off in the context. */
  evaluateAll(context: FlagContext): Promise<Readonly<Record<string, boolean>>>;
}
