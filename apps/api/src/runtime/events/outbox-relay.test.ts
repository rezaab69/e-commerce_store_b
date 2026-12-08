import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it } from 'vitest';

import { createLogger } from '../logging/logger.ts';
import { type BatchPublisher, RelayLoop } from './outbox-relay.ts';

function capture(): {
  lines: () => Record<string, unknown>[];
  logger: ReturnType<typeof createLogger>;
} {
  const chunks: string[] = [];
  return {
    lines: () => chunks.map((line) => JSON.parse(line) as Record<string, unknown>),
    logger: createLogger({
      service: 'worker',
      level: 'info',
      environment: 'test',
      version: '0',
      destination: new Writable({
        write(chunk: Buffer, _encoding, callback): void {
          chunks.push(chunk.toString('utf8'));
          callback();
        },
      }),
    }),
  };
}

/** A publisher that answers from a script, one entry per batch: a count or a failure. */
function scripted(script: (number | Error)[]): BatchPublisher & { readonly batches: number[] } {
  const batches: number[] = [];
  return {
    batches,
    publishBatch: () => {
      const next = script.shift() ?? 0;
      batches.push(batches.length);
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
    lagSeconds: () => Promise.resolve(script.length),
  };
}

async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 400 && !condition(); attempt += 1) await sleep(5);
}

describe('RelayLoop', () => {
  it('publishes batch after batch without waiting while there are events, and measures the lag', async () => {
    const publisher = scripted([5, 5, 2]);
    const loop = new RelayLoop(publisher, capture().logger, { idleMs: 60_000 });

    loop.start();
    loop.start();
    await until(() => publisher.batches.length >= 3);
    await loop.stop();

    // Three full batches without a pause, then the first empty one waits: the stop wakes it.
    expect(publisher.batches).toHaveLength(4);
    expect(loop.lagSeconds).toBe(0);
  });

  it('logs an outage once, backs off, and logs the recovery', async () => {
    const output = capture();
    const publisher = scripted([new Error('db down'), new Error('db down'), 1]);
    const loop = new RelayLoop(publisher, output.logger, { idleMs: 1, maxBackoffMs: 4 });

    loop.start();
    await until(() => publisher.batches.length >= 4);
    await loop.stop();

    const events = output.lines().map(({ event }) => event);
    expect(events.filter((event) => event === 'outbox.relay_failed')).toHaveLength(1);
    expect(events).toContainEqual('outbox.relay_recovered');
  });

  it('stops at once when it was never started', async () => {
    await expect(new RelayLoop(scripted([]), capture().logger).stop()).resolves.toBeUndefined();
  });
});
