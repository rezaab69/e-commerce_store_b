// How much of its plan a store uses (P7-WP1; BIL-006, MED-004): one meter per limit, with how near
// it is, so that the merchant is warned before a limit refuses something. Exceeding a limit, as
// after a downgrade, deletes nothing: the store only cannot add more.
import { z } from 'zod';

import type { LimitKey } from './entitlements.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

/** The limits with a meter, in the order they are shown. */
export const METERED_LIMITS = [
  'products.max',
  'storage.max_bytes',
  'staff.max',
  'themes.max_instances',
  'stores.max',
] as const satisfies readonly LimitKey[];

export type MeteredLimit = (typeof METERED_LIMITS)[number];

/** `near`: 80% or more. `reached`: nothing more fits. `over`: more than the plan allows now. */
export const USAGE_LEVELS = ['ok', 'near', 'reached', 'over'] as const;

export type UsageLevel = (typeof USAGE_LEVELS)[number];

/** The share of a limit, in percent, from which the merchant is warned. */
export const USAGE_WARNING_PERCENT = 80;

/** How near `used` is to `limit`; `null` is unlimited, which nothing comes near. */
export function usageLevelOf(used: number, limit: number | null): UsageLevel {
  if (limit === null) return 'ok';
  if (used > limit) return 'over';
  // A plan may allow none of something: it is not used up while nobody uses it.
  if (used === 0) return 'ok';
  if (used === limit) return 'reached';
  return used * 100 >= limit * USAGE_WARNING_PERCENT ? 'near' : 'ok';
}

const UsageMeter = z
  .object({
    entitlement: z.enum(METERED_LIMITS),
    used: z
      .int()
      .nonnegative()
      .meta({
        description:
          'Now: live products; bytes of media, uploads under way included; members and open ' +
          'invitations; themes in the library; open stores of the organization.',
      }),
    limit: z.int().nonnegative().nullable().meta({ description: '`null` is unlimited.' }),
    level: z.enum(USAGE_LEVELS).meta({
      description:
        `\`near\`: ${String(USAGE_WARNING_PERCENT)}% or more. \`reached\`: nothing more fits. ` +
        '`over`: more than the plan allows, as after a downgrade; nothing is deleted.',
    }),
  })
  .meta({ id: 'UsageMeter' });

export const StoreUsage = z.object({ meters: z.array(UsageMeter) }).meta({ id: 'StoreUsage' });

export const getUsage = defineRoute({
  operationId: 'getUsage',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/usage',
  summary: 'Get how much of its plan the store uses',
  tags: ['Billing'],
  permission: 'store:read',
  params: z.object({ storeId: StoreId }),
  responses: { 200: StoreUsage, 401: Problem, 403: Problem, 404: Problem },
});

export const USAGE_ROUTES = Object.freeze([getUsage] as const);
