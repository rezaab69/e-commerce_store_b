import { EventEmitter } from 'node:events';

import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';

import { INVALIDATION_CHANNEL } from './cache-invalidation.ts';
import { valkeyChannel } from './cache.module.ts';

/** The parts of an ioredis client the channel uses, recording what it is asked. */
function fakeClient() {
  const emitter = new EventEmitter();
  const published: string[] = [];
  const subscribed: string[] = [];
  const client = Object.assign(emitter, {
    publish: (channel: string, message: string) => {
      published.push(`${channel} ${message}`);
      return Promise.resolve(1);
    },
    subscribe: (channel: string) => {
      subscribed.push(channel);
      return Promise.resolve(1);
    },
  });
  // Verified boundary: the channel calls only `on`, `publish` and `subscribe`.
  return { client: client as unknown as Redis, emitter, published, subscribed };
}

describe('valkeyChannel', () => {
  it('publishes on the invalidation channel and delivers only its messages', async () => {
    const publisher = fakeClient();
    const subscriber = fakeClient();
    const received: string[] = [];
    const channel = valkeyChannel(publisher.client, subscriber.client);
    channel.listen(
      (message) => received.push(message),
      () => undefined,
    );

    await channel.publish('{"topic":"flags","key":"*"}');
    subscriber.emitter.emit('message', INVALIDATION_CHANNEL, 'first');
    subscriber.emitter.emit('message', 'another-channel', 'second');

    expect(publisher.published).toEqual([`${INVALIDATION_CHANNEL} {"topic":"flags","key":"*"}`]);
    expect(received).toEqual(['first']);
  });

  it('subscribes on every connection, and reports a reconnection as a resumption', () => {
    const subscriber = fakeClient();
    let resumed = 0;
    valkeyChannel(fakeClient().client, subscriber.client).listen(
      () => undefined,
      () => {
        resumed += 1;
      },
    );

    subscriber.emitter.emit('ready');
    expect([subscriber.subscribed, resumed]).toEqual([[INVALIDATION_CHANNEL], 0]);

    subscriber.emitter.emit('ready');
    expect([subscriber.subscribed.length, resumed]).toEqual([2, 1]);
  });
});
