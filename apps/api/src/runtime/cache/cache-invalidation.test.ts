import { manualClock } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import { CacheInvalidationBus, type InvalidationChannel } from './cache-invalidation.ts';

/** A channel that delivers what it publishes to every bus subscribed to it, like Valkey. */
function memoryChannel(): InvalidationChannel & { fail: boolean; resume(): void } {
  const listeners = new Set<(message: string) => void>();
  const resumers = new Set<() => void>();
  return {
    fail: false,
    async publish(message) {
      if (this.fail) throw new Error('Valkey is down');
      await Promise.resolve();
      for (const listener of listeners) listener(message);
    },
    listen(listener, resumed) {
      listeners.add(listener);
      resumers.add(resumed);
    },
    resume() {
      for (const resumed of resumers) resumed();
    },
  };
}

const clock = manualClock('2026-12-08T10:00:00Z');

describe('CacheInvalidationBus', () => {
  it('tells every process, this one first, which key of which cache changed', async () => {
    const channel = memoryChannel();
    const here = new CacheInvalidationBus(channel, clock, () => undefined);
    const there = new CacheInvalidationBus(channel, clock, () => undefined);
    const heard: string[] = [];
    here.subscribe('entitlements', (key) => heard.push(`here ${key}`));
    there.subscribe('entitlements', (key) => heard.push(`there ${key}`));
    there.subscribe('flags', (key) => heard.push(`flags ${key}`));

    const publishing = here.publish('entitlements', 'store-1');
    expect(heard).toEqual(['here store-1']);
    await publishing;

    expect(heard).toEqual(['here store-1', 'here store-1', 'there store-1']);
  });

  it('ignores messages that are not its own', () => {
    let deliver: (message: string) => void = () => undefined;
    const bus = new CacheInvalidationBus(
      {
        publish: () => Promise.resolve(),
        listen: (listener) => {
          deliver = listener;
        },
      },
      clock,
      () => undefined,
    );
    const handler = vi.fn();
    bus.subscribe('flags', handler);

    for (const message of ['', 'nonsense', '{"topic":1}', '{"topic":"flags"}']) deliver(message);

    expect(handler).not.toHaveBeenCalled();
  });

  it('still invalidates this process when the channel is down, and reports it', async () => {
    const channel = memoryChannel();
    channel.fail = true;
    const reports: unknown[] = [];
    const bus = new CacheInvalidationBus(channel, clock, (error) => reports.push(error));
    const handler = vi.fn();
    bus.subscribe('flags', handler);

    await expect(bus.publish('flags', '*')).resolves.toBeUndefined();
    await bus.publish('flags', '*');

    expect(handler).toHaveBeenCalledTimes(2);
    expect(reports).toHaveLength(1);
  });

  it('empties every cache when the channel is back, since messages may have been lost', () => {
    const channel = memoryChannel();
    const bus = new CacheInvalidationBus(channel, clock, () => undefined);
    const heard: string[] = [];
    bus.subscribe('flags', (key) => heard.push(`flags ${key}`));
    bus.subscribe('entitlements', (key) => heard.push(`entitlements ${key}`));

    channel.resume();

    expect(heard).toEqual(['flags *', 'entitlements *']);
  });
});
