import { Writable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { createLogger } from '../logging/logger.ts';
import { createShutdown, type ShutdownOptions } from './shutdown.ts';

function harness(overrides: Partial<ShutdownOptions> = {}): {
  steps: string[];
  shutdown: (signal: string) => Promise<void>;
  fireTimer: () => void;
} {
  const steps: string[] = [];
  let timerCallback: (() => void) | undefined;
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback): void {
      steps.push(`log ${String((JSON.parse(chunk.toString('utf8')) as { event: unknown }).event)}`);
      callback();
    },
  });
  const shutdown = createShutdown({
    beforeClose: () => steps.push('before close'),
    delayMs: 5_000,
    close: () => {
      steps.push('close');
      return Promise.resolve();
    },
    timeoutMs: 25_000,
    logger: createLogger({
      service: 'api',
      level: 'info',
      environment: 'test',
      version: '0',
      destination,
    }),
    exit: (code) => steps.push(`exit ${String(code)}`),
    sleep: (ms) => {
      steps.push(`sleep ${String(ms)}`);
      return Promise.resolve();
    },
    startTimer: (callback, ms) => {
      steps.push(`timer ${String(ms)}`);
      timerCallback = callback;
      return () => steps.push('timer cancelled');
    },
    ...overrides,
  });
  return {
    steps,
    shutdown,
    fireTimer: () => {
      timerCallback?.();
    },
  };
}

describe('createShutdown', () => {
  it('fails readiness, waits, closes, and exits with 0', async () => {
    const { steps, shutdown } = harness();

    await shutdown('SIGTERM');

    expect(steps).toEqual([
      'log shutdown.started',
      'before close',
      'timer 25000',
      'sleep 5000',
      'close',
      'timer cancelled',
      'log shutdown.completed',
      'exit 0',
    ]);
  });

  it('exits with 1 when closing fails', async () => {
    const { steps, shutdown } = harness({ close: () => Promise.reject(new Error('stuck')) });

    await shutdown('SIGTERM');

    expect(steps.slice(-3)).toEqual(['timer cancelled', 'log shutdown.failed', 'exit 1']);
  });

  it('forces the exit when the timer fires first', () => {
    const { steps, shutdown, fireTimer } = harness({ close: () => new Promise(() => undefined) });

    void shutdown('SIGTERM');
    fireTimer();

    expect(steps.slice(-2)).toEqual(['log shutdown.timed_out', 'exit 1']);
  });

  it('exits at once on a second signal', () => {
    const { steps, shutdown } = harness({ close: () => new Promise(() => undefined) });

    void shutdown('SIGINT');
    void shutdown('SIGINT');

    expect(steps.slice(-2)).toEqual(['log shutdown.forced', 'exit 1']);
  });

  it('uses real timers by default', async () => {
    const steps: string[] = [];
    const shutdown = createShutdown({
      delayMs: 1,
      close: () => Promise.resolve(),
      timeoutMs: 1_000,
      logger: createLogger({
        service: 'api',
        level: 'silent',
        environment: 'test',
        version: '0',
        destination: new Writable({
          write: (_chunk, _encoding, callback) => {
            callback();
          },
        }),
      }),
      exit: (code) => steps.push(`exit ${String(code)}`),
    });

    await shutdown('SIGTERM');

    expect(steps).toEqual(['exit 0']);
  });
});
