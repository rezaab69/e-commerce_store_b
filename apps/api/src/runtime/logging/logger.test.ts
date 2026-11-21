import { Writable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { annotateCorrelation, runWithCorrelation } from '../correlation.ts';
import {
  createLogger,
  type LogLevel,
  REDACTED,
  REDACTED_KEYS,
  REDACTION_DEPTH,
  redactionPaths,
} from './logger.ts';
import { NestPinoLogger } from './nest-logger.ts';

type Line = Record<string, unknown>;

function capture(level: LogLevel = 'trace'): {
  lines: Line[];
  text: () => string;
  logger: ReturnType<typeof createLogger>;
} {
  const chunks: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback): void {
      chunks.push(chunk.toString('utf8'));
      callback();
    },
  });
  const logger = createLogger({
    service: 'api',
    level,
    environment: 'test',
    version: '1.2.3',
    destination,
  });
  return {
    get lines(): Line[] {
      return chunks
        .join('')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Line);
    },
    text: () => chunks.join(''),
    logger,
  };
}

describe('createLogger', () => {
  it('writes one JSON line per event with the service, environment and version', () => {
    const output = capture();

    output.logger.info({ event: 'test.happened', count: 2 }, 'it happened');

    const { lines } = output;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'info',
      service: 'api',
      environment: 'test',
      version: '1.2.3',
      event: 'test.happened',
      count: 2,
      msg: 'it happened',
    });
    expect(String(lines[0]?.time)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('adds the correlation of the current request, and nothing outside one', () => {
    const output = capture();

    runWithCorrelation(
      { requestId: 'req_1', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) },
      () => {
        output.logger.info({ event: 'inside' });
      },
    );
    output.logger.info({ event: 'outside' });

    expect(output.lines[0]).toMatchObject({
      requestId: 'req_1',
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
    });
    expect(output.lines[1]).not.toHaveProperty('requestId');
  });

  it('keeps every listed key out, at the top level and nested', () => {
    const output = capture();
    const secret = 'sensitive-value-1';

    output.logger.info({
      password: secret,
      req: {
        headers: { authorization: `Bearer ${secret}`, cookie: secret, 'set-cookie': [secret] },
      },
      customer: { email: secret, phone: secret, address: { postalCode: secret } },
      a: { b: { c: { d: { token: secret } } } },
      err: { config: { DATABASE_URL: secret } },
    });

    expect(output.text()).not.toContain(secret);
    expect(output.lines[0]).toMatchObject({
      password: REDACTED,
      req: { headers: { authorization: REDACTED, cookie: REDACTED, 'set-cookie': REDACTED } },
      customer: { email: REDACTED, address: { postalCode: REDACTED } },
      a: { b: { c: { d: { token: REDACTED } } } },
    });
  });

  it('redacts every key of the list', () => {
    const output = capture();
    const secret = 'sensitive-value-2';

    output.logger.info({ nested: Object.fromEntries(REDACTED_KEYS.map((key) => [key, secret])) });

    expect(output.text()).not.toContain(secret);
  });

  it('adds the store and actor once they are known, and nothing outside a request', () => {
    const output = capture();

    annotateCorrelation({ storeId: 'outside' });
    runWithCorrelation({ requestId: 'req_1' }, () => {
      output.logger.info({ event: 'before' });
      annotateCorrelation({ storeId: 'store-1' });
      annotateCorrelation({ actorId: 'usr_1' });
      output.logger.info({ event: 'after' });
    });
    output.logger.info({ event: 'outside' });

    expect(output.lines[0]).not.toHaveProperty('storeId');
    expect(output.lines[1]).toMatchObject({
      requestId: 'req_1',
      storeId: 'store-1',
      actorId: 'usr_1',
    });
    expect(output.lines[2]).not.toHaveProperty('storeId');
  });

  it('keeps the values a database error carries out of the line', () => {
    const output = capture();
    const cause = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
      constraint: 'users_email_key',
      detail: 'Key (email)=(ana@example.com) already exists.',
    });
    const failed = Object.assign(
      new Error(
        'Failed query: insert into "users" ("email") values ($1)\nparams: ana@example.com',
        {
          cause,
        },
      ),
      { params: ['ana@example.com'] },
    );

    // Without a message, pino would take the error's own message: both forms are covered.
    output.logger.error({ event: 'failed', err: failed });
    output.logger.error(failed);

    expect(output.text()).not.toContain('ana@example.com');
    expect(output.lines.map(({ msg }) => msg)).toEqual([
      'Failed query: insert into "users" ("email") values ($1)\nparams: [redacted]',
      'Failed query: insert into "users" ("email") values ($1)\nparams: [redacted]',
    ]);
    expect(output.lines[0]).toMatchObject({
      err: {
        message: 'Failed query: insert into "users" ("email") values ($1)\nparams: [redacted]',
        cause: { code: '23505', constraint: 'users_email_key' },
      },
    });
  });

  it('serializes errors with their message and stack', () => {
    const output = capture();

    output.logger.error({ err: new Error('boom'), event: 'failed' });

    expect(output.lines[0]).toMatchObject({ err: { type: 'Error', message: 'boom' } });
    expect(String((output.lines[0]?.err as Line).stack)).toContain('logger.test.ts');
  });

  it('drops lines below its level', () => {
    const output = capture('warn');

    output.logger.info({ event: 'quiet' });
    output.logger.warn({ event: 'loud' });

    expect(output.lines.map((line) => line.event)).toEqual(['loud']);
  });
});

describe('redactionPaths', () => {
  it('covers the top level and each level below it', () => {
    expect(redactionPaths(['password'], 2)).toEqual(['password', '*.password', '*.*.password']);
  });

  it('uses bracket notation for keys that are not identifiers', () => {
    expect(redactionPaths(['set-cookie'], 2)).toEqual(['*["set-cookie"]', '*.*["set-cookie"]']);
  });

  it('is used with the documented depth', () => {
    expect(REDACTION_DEPTH).toBeGreaterThanOrEqual(4);
  });
});

describe('NestPinoLogger', () => {
  it('writes Nest messages with their context at the matching level', () => {
    const output = capture();
    const nest = new NestPinoLogger(output.logger);

    nest.log('Mapped {/healthz, GET} route', 'RouterExplorer');
    nest.warn('careful', 'Scanner');
    nest.debug('details', { key: 'value' }, 'Injector');
    nest.verbose('more details');
    nest.fatal('dying', 'Main');

    expect(output.lines.map(({ level, context, msg }) => ({ level, context, msg }))).toEqual([
      { level: 'info', context: 'RouterExplorer', msg: 'Mapped {/healthz, GET} route' },
      { level: 'warn', context: 'Scanner', msg: 'careful' },
      { level: 'debug', context: 'Injector', msg: 'details' },
      { level: 'trace', context: undefined, msg: 'more details' },
      { level: 'fatal', context: 'Main', msg: 'dying' },
    ]);
    expect(output.lines[2]).toMatchObject({ key: 'value', event: 'nest' });
  });

  it('keeps the stack of an error, and serializes thrown errors and other values', () => {
    const output = capture();
    const nest = new NestPinoLogger(output.logger);

    nest.error('failed', 'Error: failed\n    at somewhere', 'ExceptionHandler');
    nest.error(new Error('thrown'));
    nest.log({ some: 'object' });

    expect(output.lines[0]).toMatchObject({
      level: 'error',
      context: 'ExceptionHandler',
      stack: 'Error: failed\n    at somewhere',
    });
    expect(output.lines[1]).toMatchObject({
      level: 'error',
      msg: 'thrown',
      err: { message: 'thrown' },
    });
    expect(output.lines[2]).toMatchObject({ level: 'info', value: { some: 'object' } });
  });
});
