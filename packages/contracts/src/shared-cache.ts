// The storefront's shared data cache in Valkey (storefront §8; system architecture §9; P3.9.1), as
// far as the two sides that use it must agree: the storefront keeps Storefront API answers there
// under their cache tags, and the worker's invalidation job marks tags invalidated there. Neither
// side reads the other's code, so the key layout and the meaning of a tag's value live here.
//
// A tag's key holds the moment it was last invalidated, in microseconds of Valkey's own clock
// (`TIME`), so no two machines' clocks are ever compared. An answer is good while it was asked for
// after every one of its tags was last invalidated; the storefront reads the same clock before it
// asks the API, so an invalidation that arrives while the API answers makes that answer stale.
import type { CacheTag } from './cache-tags.ts';

/** Every key of the shared cache starts with this; Valkey also holds queues, caches and limits. */
export const SHARED_CACHE_PREFIX = 'sfc';

/** How long the storefront keeps an answer in Valkey, at most, in seconds. */
export const SHARED_CACHE_ENTRY_TTL_SECONDS = 3_600;

/**
 * How long a tag's invalidation is remembered, in seconds: longer than any answer is kept, so no
 * answer kept before an invalidation outlives the record of it.
 */
export const TAG_INVALIDATION_TTL_SECONDS = 2 * SHARED_CACHE_ENTRY_TTL_SECONDS;

/** The prefix of the tags' keys; the tag follows it. */
export const TAG_KEY_PREFIX = `${SHARED_CACHE_PREFIX}:tag:`;

/** The key that holds when `tag` was last invalidated. */
export function tagInvalidationKey(tag: CacheTag): string {
  return `${TAG_KEY_PREFIX}${tag}`;
}

/**
 * The channel the worker announces invalidated tags on, as a JSON array, once they are marked: for
 * what an instance keeps in its own memory without asking Valkey, its host map (P5.7.5). A message
 * can be lost, so nothing depends on it but how soon a change is seen.
 */
export const INVALIDATED_TAGS_CHANNEL = `${SHARED_CACHE_PREFIX}:invalidated`;

/**
 * Marks the tags whose keys are `KEYS` invalidated now, by Valkey's clock, for `ARGV[1]` seconds;
 * answers the moment as a decimal number of microseconds. Effects replication (Valkey 7 and later)
 * lets a script write what `TIME` returned.
 */
export const INVALIDATE_TAGS_SCRIPT = `
local t = redis.call('TIME')
local now = t[1] .. string.format('%06d', tonumber(t[2]))
for _, key in ipairs(KEYS) do
  redis.call('SET', key, now, 'EX', ARGV[1])
end
return now
`;

/** The prefix of the answers' keys; a hash of the request's cache key follows it. */
export const ENTRY_KEY_PREFIX = `${SHARED_CACHE_PREFIX}:entry:`;

/** The prefix of the keys that say one instance is asking the API for an answer. */
export const LOCK_KEY_PREFIX = `${SHARED_CACHE_PREFIX}:lock:`;

/**
 * Reads the answer kept in the hash `KEYS[1]` (field `d`, the answer; field `t`, its tags separated
 * by commas) with the latest invalidation among its tags, whose keys start with `ARGV[1]`, and
 * Valkey's clock: `[answer or nil, latest invalidation in microseconds or '0', seconds,
 * microseconds]`. One round trip, and no moment between reading the answer and its tags.
 */
export const LOOKUP_SCRIPT = `
local entry = redis.call('HMGET', KEYS[1], 'd', 't')
local t = redis.call('TIME')
local latest = '0'
local latestN = 0
if entry[1] and entry[2] and entry[2] ~= '' then
  local keys = {}
  for tag in string.gmatch(entry[2], '[^,]+') do
    keys[#keys + 1] = ARGV[1] .. tag
  end
  local times = redis.call('MGET', unpack(keys))
  for _, v in ipairs(times) do
    if v then
      local n = tonumber(v)
      if n > latestN then
        latestN = n
        latest = v
      end
    end
  end
end
return { entry[1], latest, t[1], t[2] }
`;

/** Deletes the lock `KEYS[1]` only while it still holds the token `ARGV[1]`. */
export const UNLOCK_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

/** Valkey's `TIME` reply, seconds and microseconds, as microseconds. */
export function microsOf(seconds: string, micros: string): number {
  return Number(seconds) * 1_000_000 + Number(micros);
}
