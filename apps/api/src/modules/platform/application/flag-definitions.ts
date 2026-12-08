// The flags as the evaluation reads them (PLT-005): every flag of `platform.feature_flags`, cached
// for 60 s in each process and dropped by every process when a flag changes (system architecture
// §9). Rules that do not fit their schema turn the flag off rather than on.
import type { Clock, Uuid } from '@sb/core';
import { z } from 'zod';

import { EVERY_KEY } from '../../../runtime/cache/cache-invalidation.ts';
import { ExpiringCache } from '../../../runtime/cache/expiring-cache.ts';
import type { FlagDefinition, FlagRules } from '../domain/flag-rules.ts';
import type { FlagRepository, StoredFlag } from './ports.ts';

/** The cache topic of flags; its only key is `EVERY_KEY`. */
export const FLAGS_TOPIC = 'platform.flags';

const TTL_MS = 60_000;

/** The shape of `rules` (data model §3). */
export const FlagRulesSchema = z.strictObject({
  stores: z.array(z.uuid()).max(1_000).optional(),
  percentage: z.int().min(0).max(100).optional(),
  staff: z.boolean().optional(),
});

/** The rules of a stored flag, or `invalid` when they do not fit their schema. */
export function parseRules(rules: unknown): FlagRules | null | 'invalid' {
  if (rules === null) return null;
  const parsed = FlagRulesSchema.safeParse(rules);
  if (!parsed.success) return 'invalid';
  const { stores, percentage, staff } = parsed.data;
  return {
    // Verified boundary: the schema checked that each is a UUID.
    ...(stores === undefined ? {} : { stores: stores as Uuid[] }),
    ...(percentage === undefined ? {} : { percentage }),
    ...(staff === undefined ? {} : { staff }),
  };
}

function definitionOf(flag: StoredFlag): FlagDefinition {
  const rules = parseRules(flag.rules);
  return rules === 'invalid'
    ? { key: flag.key, enabled: false, rules: null }
    : { key: flag.key, enabled: flag.enabled, rules };
}

export interface Subscriptions {
  subscribe(topic: string, handler: (key: string) => void): void;
}

export class FlagDefinitions {
  readonly #repository: Pick<FlagRepository, 'list'>;
  readonly #cache: ExpiringCache<typeof EVERY_KEY, ReadonlyMap<string, FlagDefinition>>;

  constructor(repository: Pick<FlagRepository, 'list'>, clock: Clock, invalidation: Subscriptions) {
    this.#repository = repository;
    this.#cache = new ExpiringCache(clock, TTL_MS);
    invalidation.subscribe(FLAGS_TOPIC, () => {
      this.#cache.clear();
    });
  }

  /** Every flag, by key. */
  all(): Promise<ReadonlyMap<string, FlagDefinition>> {
    return this.#cache.get(EVERY_KEY, async () => {
      const flags = await this.#repository.list();
      return new Map(flags.map((flag) => [flag.key, definitionOf(flag)]));
    });
  }
}
