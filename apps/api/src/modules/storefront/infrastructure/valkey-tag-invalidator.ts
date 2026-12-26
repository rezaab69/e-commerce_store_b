// Tag invalidation in the storefront's shared cache in Valkey (P3.9.3): each tag's key gets the
// moment of the invalidation by Valkey's clock, in one script, as `@sb/contracts/shared-cache`
// describes. The storefront drops every answer it kept before that moment under the tag.
import type { CacheTag } from '@sb/contracts';
import {
  INVALIDATE_TAGS_SCRIPT,
  INVALIDATED_TAGS_CHANNEL,
  TAG_INVALIDATION_TTL_SECONDS,
  tagInvalidationKey,
} from '@sb/contracts/shared-cache';
import type { Redis } from 'ioredis';

import type { TagInvalidator } from '../application/ports.ts';

export class ValkeyTagInvalidator implements TagInvalidator {
  readonly #valkey: Pick<Redis, 'eval' | 'publish'>;

  constructor(valkey: Pick<Redis, 'eval' | 'publish'>) {
    this.#valkey = valkey;
  }

  async invalidate(tags: readonly CacheTag[]): Promise<void> {
    if (tags.length === 0) return;
    const keys = tags.map((tag) => tagInvalidationKey(tag));
    await this.#valkey.eval(
      INVALIDATE_TAGS_SCRIPT,
      keys.length,
      ...keys,
      String(TAG_INVALIDATION_TTL_SECONDS),
    );
    // For what the storefront's instances keep in memory: which store is at a host.
    await this.#valkey.publish(INVALIDATED_TAGS_CHANNEL, JSON.stringify(tags));
  }
}
