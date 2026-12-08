// The entitlement vocabulary (product vision §9; BIL-001): what a plan allows a store, key by key.
// Plans are data built from these keys; the server checks them through `EntitlementsService` at
// the point of use, and never compares plan names. Feature flags (PLT-005) are separate: they
// roll unfinished work out and are removed once it is released (system architecture §14).
import { z } from 'zod';

/** The support tiers a plan may grant, lowest first. */
export const SUPPORT_LEVELS = ['standard', 'priority', 'dedicated'] as const;

/** Every entitlement key and its kind (product vision §9). */
export const ENTITLEMENT_KINDS = {
  'stores.max': 'limit',
  'staff.max': 'limit',
  'products.max': 'limit',
  'storage.max_bytes': 'limit',
  'themes.max_instances': 'limit',
  'domains.custom': 'feature',
  'discounts.automatic': 'feature',
  'checkout.abandoned_recovery': 'feature',
  'analytics.reports': 'feature',
  'api.access': 'feature',
  'branding.remove_badge': 'feature',
  transaction_fee_bps: 'number',
  'support.level': 'enum',
} as const;

type Kinds = typeof ENTITLEMENT_KINDS;

export type EntitlementKey = keyof Kinds;

/** A key whose value is a count the store may reach; `null` is unlimited. */
export type LimitKey = {
  [K in EntitlementKey]: Kinds[K] extends 'limit' ? K : never;
}[EntitlementKey];

/** A key whose value says whether the store may use a feature. */
export type FeatureKey = {
  [K in EntitlementKey]: Kinds[K] extends 'feature' ? K : never;
}[EntitlementKey];

export const ENTITLEMENT_KEYS = Object.keys(ENTITLEMENT_KINDS) as readonly EntitlementKey[];

const ENTITLEMENT_KEY_SET: ReadonlySet<string> = new Set(ENTITLEMENT_KEYS);

export function isEntitlementKey(value: string): value is EntitlementKey {
  return ENTITLEMENT_KEY_SET.has(value);
}

function limit(description: string) {
  return z
    .int()
    .min(0)
    .nullable()
    .meta({ description: `${description}; \`null\` is unlimited.` });
}

function feature(description: string) {
  return z.boolean().meta({ description });
}

/** What a store may do: every key of the vocabulary, with its value for the store. */
export const Entitlements = z
  .strictObject({
    'stores.max': limit('Stores per organization'),
    'staff.max': limit('Staff accounts per store'),
    'products.max': limit('Products per store (fair-use ceiling)'),
    'storage.max_bytes': limit('Media storage per store, in bytes'),
    'themes.max_instances': limit('Theme instances kept in the library'),
    'domains.custom': feature('Connect custom domains'),
    'discounts.automatic': feature('Automatic and advanced discounts'),
    'checkout.abandoned_recovery': feature('Abandoned-checkout emails'),
    'analytics.reports': feature('Detailed reports and exports'),
    'api.access': feature('API tokens and webhooks'),
    'branding.remove_badge': feature('Remove "Powered by" from the storefront'),
    transaction_fee_bps: z
      .int()
      .min(0)
      .max(10_000)
      .meta({ description: 'Platform fee on orders, in basis points.' }),
    'support.level': z.enum(SUPPORT_LEVELS).meta({ description: 'Support tier.' }),
  })
  .meta({
    id: 'Entitlements',
    description: 'What the store’s plan allows, with the platform’s overrides for the store.',
  });

export type Entitlements = z.output<typeof Entitlements>;

/** The schema of one entitlement's value, to check an override of that key. */
export function entitlementValueSchema(key: EntitlementKey): z.ZodType {
  return Entitlements.shape[key];
}

/** A feature flag's key: lowercase, with digits, dots, hyphens and underscores. */
export const FEATURE_FLAG_KEY_PATTERN = /^[a-z][a-z0-9_.-]{1,63}$/;

export const FeatureFlagKey = z.string().regex(FEATURE_FLAG_KEY_PATTERN);

/** Every feature flag the platform defines, on or off for the context it was evaluated in. */
export const FeatureFlagValues = z.record(FeatureFlagKey, z.boolean()).meta({
  id: 'FeatureFlagValues',
  description:
    'Temporary switches for unfinished work, by key. A key that is absent is off; flags are ' +
    'removed once their feature is fully released.',
});
