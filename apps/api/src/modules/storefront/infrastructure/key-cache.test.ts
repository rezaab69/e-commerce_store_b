import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  CacheInvalidationBus,
  type InvalidationChannel,
} from '../../../runtime/cache/cache-invalidation.ts';
import type { PublishableKeyRecord } from '../application/ports.ts';
import { CachedKeyLookup } from './key-cache.ts';

const storeA = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const keyId = '0193c0a0-0000-7000-8000-00000000000c' as Uuid;

describe('the key cache', () => {
  const record = (key: string): PublishableKeyRecord => ({
    id: keyId,
    storeId: storeA,
    name: 'Web',
    key,
    allowedOrigins: [],
    createdAt: new Date(0),
  });

  function cacheOf(existing: Set<string>) {
    const clock = manualClock('2026-12-14T12:00:00Z');
    const channel: InvalidationChannel = {
      publish: () => Promise.resolve(),
      listen: () => undefined,
    };
    const bus = new CacheInvalidationBus(channel, clock, () => undefined);
    const loads: string[] = [];
    const load = (key: string) => {
      loads.push(key);
      return Promise.resolve(existing.has(key) ? record(key) : null);
    };
    return {
      clock,
      loads,
      mine: new CachedKeyLookup(load, clock, bus),
      other: new CachedKeyLookup(load, clock, bus),
    };
  }

  it('keeps a key for a minute, and never one that does not exist', async () => {
    const { mine, loads, clock } = cacheOf(new Set(['pk_a']));

    expect(mine.known('pk_a')).toBeUndefined();
    await mine.find('pk_a');
    await mine.find('pk_a');
    expect(mine.known('pk_a')?.storeId).toBe(storeA);
    expect(loads).toEqual(['pk_a']);
    await mine.find('pk_x');
    await mine.find('pk_x');
    expect(mine.known('pk_x')).toBeUndefined();
    expect(loads).toEqual(['pk_a', 'pk_x', 'pk_x']);

    clock.advance(60_000);
    expect(mine.known('pk_a')).toBeUndefined();
  });

  it('drops a deleted key in every process', async () => {
    const existing = new Set(['pk_a']);
    const { mine, other } = cacheOf(existing);
    await Promise.all([mine.find('pk_a'), other.find('pk_a')]);

    existing.delete('pk_a');
    await mine.forget('pk_a');

    expect(await mine.find('pk_a')).toBeNull();
    expect(await other.find('pk_a')).toBeNull();
  });
});
