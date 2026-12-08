import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { type BaseTransportOptions, createTransport, type Transport } from '@sentry/core';
import { describe, expect, it } from 'vitest';

import { createErrorReporter, NO_ERROR_REPORTER } from './error-reporter.ts';

const DSN = 'https://public@errors.example/1';
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const SPAN_ID = '00f067aa0ba902b7';

/** A failed query as drizzle-orm reports it, caused by a pg error quoting the row. */
function failedQuery(): Error {
  const cause = Object.assign(
    new Error('duplicate key value violates unique constraint "users_email_key"'),
    { code: '23505', detail: 'Key (email)=(ana@example.com) already exists.' },
  );
  return Object.assign(
    new Error('Failed query: insert into "users" ("email") values ($1)\nparams: ana@example.com', {
      cause,
    }),
    { params: ['ana@example.com'] },
  );
}

type Item = Record<string, unknown>;

/** A transport that keeps the items of every envelope it is given. */
function capturing(): { items: Item[]; transport: (options: BaseTransportOptions) => Transport } {
  const items: Item[] = [];
  return {
    items,
    transport: (options) =>
      createTransport(options, (request) => {
        const text =
          typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body);
        // An envelope is a header line, then a header line and a payload line per item.
        const lines = text.split('\n').filter(Boolean);
        for (let index = 2; index < lines.length; index += 2) {
          items.push(JSON.parse(lines[index] ?? '{}') as Item);
        }
        return Promise.resolve({ statusCode: 200 });
      }),
  };
}

describe('createErrorReporter', () => {
  it('reports nothing without a DSN', async () => {
    const reporter = createErrorReporter({
      dsn: undefined,
      service: 'api',
      release: 'storebuilder@abc1234',
      environment: 'test',
    });

    expect(reporter).toBe(NO_ERROR_REPORTER);
    reporter.report(new Error('ignored'));
    await expect(reporter.flush(100)).resolves.toBe(true);
  });

  it('sends the error with its release, environment, tags and trace, and no data values', async () => {
    const { items, transport } = capturing();
    const reporter = createErrorReporter({
      dsn: DSN,
      service: 'api',
      release: 'storebuilder@abc1234',
      environment: 'staging',
      transport,
    });

    reporter.report(failedQuery(), {
      tags: { route: '/admin/v1/users', store: undefined, status: 500 },
      traceId: TRACE_ID,
      spanId: SPAN_ID,
    });
    await expect(reporter.flush(2_000)).resolves.toBe(true);

    expect(items).toHaveLength(1);
    const [event] = items;
    expect(JSON.stringify(event)).not.toContain('ana@example.com');
    expect(event).toMatchObject({
      level: 'error',
      release: 'storebuilder@abc1234',
      environment: 'staging',
      platform: 'node',
      tags: { service: 'api', route: '/admin/v1/users', status: 500 },
      contexts: { trace: { trace_id: TRACE_ID } },
    });
    expect(event?.tags).not.toHaveProperty('store');
    expect(event).not.toHaveProperty('request');
    expect(event).not.toHaveProperty('user');
    const values = (event?.exception as { values: { type: string; value: string }[] }).values;
    expect(values.map(({ value }) => value)).toEqual([
      'duplicate key value violates unique constraint "users_email_key"',
      'Failed query: insert into "users" ("email") values ($1)\nparams: [redacted]',
    ]);
  });

  it('reports a fatal error as fatal, and a thrown value that is not an error', async () => {
    const { items, transport } = capturing();
    const reporter = createErrorReporter({
      dsn: DSN,
      service: 'worker',
      release: 'storebuilder@development',
      environment: 'test',
      transport,
    });

    reporter.report(new Error('out of memory'), { level: 'fatal' });
    reporter.report('a string');
    await reporter.flush(2_000);

    expect(items.map(({ level }) => level)).toEqual(['fatal', 'error']);
    expect(JSON.stringify(items[1])).toContain('a string');
  });

  it('posts envelopes to the tracker named by the DSN', async () => {
    const received: { method: string | undefined; url: string | undefined }[] = [];
    const tracker = createServer((request, response) => {
      received.push({ method: request.method, url: request.url });
      request.resume();
      request.on('end', () => response.end());
    });
    tracker.listen(0, '127.0.0.1');
    await once(tracker, 'listening');
    const { port } = tracker.address() as AddressInfo;
    try {
      const reporter = createErrorReporter({
        dsn: `http://public@127.0.0.1:${port}/7`,
        service: 'api',
        release: 'storebuilder@development',
        environment: 'test',
      });

      reporter.report(new Error('boom'));
      await expect(reporter.flush(5_000)).resolves.toBe(true);

      expect(received).toHaveLength(1);
      expect(received[0]?.method).toBe('POST');
      expect(received[0]?.url).toMatch(/^\/api\/7\/envelope\/\?/);
    } finally {
      tracker.close();
    }
  });
});
