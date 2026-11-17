import { Writable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { createLogger } from '../logging/logger.ts';
import { type DependencyCheck, ReadinessService, withTimeout } from './readiness.ts';

function quietLogger(): { events: () => string[]; logger: ReturnType<typeof createLogger> } {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback): void {
      lines.push(chunk.toString('utf8'));
      callback();
    },
  });
  return {
    events: () => lines.map((line) => String((JSON.parse(line) as { event: unknown }).event)),
    logger: createLogger({
      service: 'api',
      level: 'info',
      environment: 'test',
      version: '0',
      destination,
    }),
  };
}

/** A check whose outcome the test switches. */
function switchable(name: string, critical: boolean): DependencyCheck & { up: boolean } {
  return {
    name,
    critical,
    up: true,
    async check(): Promise<void> {
      await Promise.resolve();
      if (!this.up) throw new Error(`${name} refused the connection`);
    },
  };
}

function service(...checks: DependencyCheck[]): {
  readiness: ReadinessService;
  events: () => string[];
} {
  const { logger, events } = quietLogger();
  return { readiness: new ReadinessService(checks, logger), events };
}

describe('ReadinessService', () => {
  it('is ready when every dependency is up', async () => {
    const { readiness } = service(switchable('database', true), switchable('valkey', false));

    const result = await readiness.check();

    expect(result.httpStatus).toBe(200);
    expect(result.readiness.status).toBe('ready');
    expect(result.readiness.checks).toEqual([
      { name: 'database', status: 'up', critical: true, durationMs: expect.any(Number) as number },
      { name: 'valkey', status: 'up', critical: false, durationMs: expect.any(Number) as number },
    ]);
  });

  it('stays ready but degraded when only a non-critical dependency is down', async () => {
    const valkey = switchable('valkey', false);
    valkey.up = false;
    const { readiness } = service(switchable('database', true), valkey);

    const result = await readiness.check();

    expect(result.httpStatus).toBe(200);
    expect(result.readiness.status).toBe('degraded');
    expect(result.readiness.checks[1]?.status).toBe('down');
  });

  it('is not ready when a critical dependency is down', async () => {
    const database = switchable('database', true);
    database.up = false;
    const { readiness } = service(database, switchable('valkey', false));

    const result = await readiness.check();

    expect(result.httpStatus).toBe(503);
    expect(result.readiness.status).toBe('not_ready');
  });

  it('counts a check that does not answer in time as down', async () => {
    const hanging: DependencyCheck = {
      name: 'database',
      critical: true,
      check: () => new Promise(() => undefined),
    };
    const { readiness } = service(hanging);

    const result = await readiness.check(20);

    expect(result.readiness.checks[0]?.status).toBe('down');
  });

  it('fails without checking anything once shutdown has begun', async () => {
    let checked = false;
    const { readiness } = service({
      name: 'database',
      critical: true,
      check: () => {
        checked = true;
        return Promise.resolve();
      },
    });

    readiness.markShuttingDown();
    const result = await readiness.check();

    expect(result).toEqual({ httpStatus: 503, readiness: { status: 'shutting_down', checks: [] } });
    expect(checked).toBe(false);
  });

  it('logs when a dependency goes down and comes back, not on every probe', async () => {
    const database = switchable('database', true);
    const { readiness, events } = service(database);

    await readiness.check();
    database.up = false;
    await readiness.check();
    await readiness.check();
    database.up = true;
    await readiness.check();
    await readiness.check();

    expect(events()).toEqual(['readiness.dependency_down', 'readiness.dependency_up']);
  });
});

describe('withTimeout', () => {
  it('returns the value of a promise that settles in time', async () => {
    await expect(withTimeout(Promise.resolve(7), 50, 'fast')).resolves.toBe(7);
  });

  it('rejects, naming the dependency, when the promise is too slow', async () => {
    await expect(withTimeout(new Promise(() => undefined), 10, 'slow')).rejects.toThrow(
      'slow did not answer within 10 ms',
    );
  });
});
