import { describe, expect, it } from 'vitest';

import { cacheTags } from './cache-tags.ts';
import {
  INVALIDATE_TAGS_SCRIPT,
  microsOf,
  SHARED_CACHE_ENTRY_TTL_SECONDS,
  TAG_INVALIDATION_TTL_SECONDS,
  tagInvalidationKey,
} from './shared-cache.ts';

describe('the shared cache protocol', () => {
  it('keeps each tag under a key of its own', () => {
    expect(tagInvalidationKey(cacheTags.product('prd_1'))).toBe('sfc:tag:product:prd_1');
    expect(tagInvalidationKey(cacheTags.store('store_1'))).toBe('sfc:tag:store:store_1');
  });

  it('remembers an invalidation for longer than any answer is kept', () => {
    expect(TAG_INVALIDATION_TTL_SECONDS).toBeGreaterThan(SHARED_CACHE_ENTRY_TTL_SECONDS);
  });

  it('reads Valkey time as microseconds, exactly', () => {
    expect(microsOf('1765000000', '000042')).toBe(1_765_000_000_000_042);
    expect(Number.isSafeInteger(microsOf('4102444800', '999999'))).toBe(true);
  });

  it('pads the microseconds the script writes, so its values stay ordered', () => {
    expect(INVALIDATE_TAGS_SCRIPT).toContain("string.format('%06d'");
    expect(INVALIDATE_TAGS_SCRIPT).toContain("'EX', ARGV[1]");
  });
});
