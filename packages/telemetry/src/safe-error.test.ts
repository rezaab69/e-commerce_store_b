import { describe, expect, it } from 'vitest';

import { serializeError, toSafeError } from './safe-error.ts';

// The shapes of the errors that carry data values in this stack, built the way their libraries
// build them: drizzle-orm 0.45 puts the query parameters in the message, pg puts row values in
// `detail`, and ioredis attaches the command with its arguments.
class DrizzleQueryError extends Error {
  readonly query: string;
  readonly params: unknown[];

  constructor(query: string, params: unknown[], cause?: unknown) {
    super(`Failed query: ${query}\nparams: ${params.join(',')}`);
    this.query = query;
    this.params = params;
    this.cause = cause;
  }
}

class DatabaseError extends Error {
  readonly code = '23505';
  readonly severity = 'ERROR';
  readonly detail = 'Key (email)=(ana@example.com) already exists.';
  readonly where = 'SQL statement "insert into users values (\'ana@example.com\')"';
  readonly constraint = 'users_email_key';
  readonly table = 'users';
  readonly schema = 'platform';
}

class ReplyError extends Error {
  readonly command = { name: 'set', args: ['session:secret-session-token', 'value'] };
}

const SECRET_VALUES = ['ana@example.com', 'secret-session-token', 'Ana Lima'];

function uniqueViolation(): DrizzleQueryError {
  return new DrizzleQueryError(
    'insert into "users" ("email", "name") values ($1, $2)',
    ['ana@example.com', 'Ana Lima'],
    new DatabaseError('duplicate key value violates unique constraint "users_email_key"'),
  );
}

function expectNoSecret(value: unknown): void {
  const text = JSON.stringify(value);
  for (const secret of SECRET_VALUES) expect(text).not.toContain(secret);
}

describe('serializeError', () => {
  it('keeps the type, message, stack and diagnostic fields of an error', () => {
    const error = Object.assign(new TypeError('bad input'), { code: 'E_BAD' });

    expect(serializeError(error)).toMatchObject({
      type: 'TypeError',
      message: 'bad input',
      code: 'E_BAD',
      stack: expect.stringContaining('safe-error.test.ts') as unknown,
    });
  });

  it('removes the query parameters of a failed query and keeps the parameterized query', () => {
    const serialized = serializeError(uniqueViolation());

    expectNoSecret(serialized);
    expect(serialized).toMatchObject({
      type: 'DrizzleQueryError',
      message:
        'Failed query: insert into "users" ("email", "name") values ($1, $2)\nparams: [redacted]',
      query: 'insert into "users" ("email", "name") values ($1, $2)',
    });
    expect(serialized.stack).toContain('params: [redacted]');
    expect(serialized.stack).toContain('safe-error.test.ts');
    expect(serialized).not.toHaveProperty('params');
  });

  it('keeps the code and constraint of a database error but not its row values', () => {
    const serialized = serializeError(uniqueViolation());

    expect(serialized.cause).toEqual(
      expect.objectContaining({
        type: 'DatabaseError',
        message: 'duplicate key value violates unique constraint "users_email_key"',
        code: '23505',
        severity: 'ERROR',
        constraint: 'users_email_key',
        table: 'users',
        schema: 'platform',
      }),
    );
    expect(serialized.cause).not.toHaveProperty('detail');
    expect(serialized.cause).not.toHaveProperty('where');
  });

  it('leaves out every field that is not on the allow-list', () => {
    const serialized = serializeError(new ReplyError('ERR wrong type'));

    expectNoSecret(serialized);
    expect(serialized).not.toHaveProperty('command');
  });

  it('removes query parameters wherever a message carries them', () => {
    const rethrown = new Error(uniqueViolation().message);

    expectNoSecret(serializeError(rethrown));
  });

  it('follows causes to a limited depth and stops at a cycle', () => {
    const first = new Error('first');
    const second = new Error('second', { cause: first });
    first.cause = second;
    let deep: Error = new Error('level 0');
    for (let level = 1; level <= 10; level += 1) {
      deep = new Error(`level ${String(level)}`, { cause: deep });
    }

    expect(serializeError(second)).toMatchObject({
      message: 'second',
      cause: { message: 'first', cause: { type: 'Error', message: '[circular]' } },
    });
    expect(JSON.stringify(serializeError(deep))).not.toContain('level 0');
  });

  it('serializes the errors of an AggregateError', () => {
    const aggregate = new AggregateError([uniqueViolation(), new Error('other')], 'two failures');

    const serialized = serializeError(aggregate);

    expectNoSecret(serialized);
    expect(serialized).toMatchObject({
      type: 'AggregateError',
      errors: [{ type: 'DrizzleQueryError' }, { message: 'other' }],
    });
  });

  it('describes thrown values that are not errors', () => {
    expect(serializeError('timed out')).toEqual({ type: 'string', message: 'timed out' });
    expect(serializeError(42)).toEqual({ type: 'number', message: '42' });
    expect(serializeError(null)).toEqual({ type: 'null', message: 'null' });
    expect(serializeError({ email: 'ana@example.com' })).toEqual({
      type: 'object',
      message: 'A value that is not an Error was thrown',
    });
  });

  it('uses the name of an error whose constructor is anonymous', () => {
    const error = Object.assign(Object.create(null) as object, {
      name: 'CustomError',
      message: 'odd',
    });
    Object.setPrototypeOf(error, Error.prototype);
    Object.defineProperty(error, 'constructor', { value: undefined });

    expect(serializeError(error)).toMatchObject({ type: 'CustomError', message: 'odd' });
  });
});

describe('toSafeError', () => {
  it('returns an Error carrying only the safe parts of the original', () => {
    const safe = toSafeError(uniqueViolation());

    expect(safe).toBeInstanceOf(Error);
    expect(safe.name).toBe('DrizzleQueryError');
    expect(safe.message).toContain('params: [redacted]');
    expect(safe.stack).toContain('safe-error.test.ts');
    expect(safe).toHaveProperty('query');
    expect(safe).not.toHaveProperty('params');
    expect(safe.cause).toBeInstanceOf(Error);
    expect(safe.cause).toHaveProperty('constraint', 'users_email_key');
    expect(safe.cause).not.toHaveProperty('detail');
    expectNoSecret([safe.message, safe.stack, (safe.cause as Error).message]);
  });

  it('wraps a value that is not an error', () => {
    const safe = toSafeError('timed out');

    expect(safe).toBeInstanceOf(Error);
    expect(safe.message).toBe('timed out');
    expect(safe.name).toBe('string');
  });
});
