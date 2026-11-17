import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  EnvValidationError,
  envHex,
  envInteger,
  envList,
  envPort,
  envSecret,
  envUrl,
  validateEnv,
} from './env.ts';

function issuesOf(run: () => unknown): readonly { variable: string; message: string }[] {
  try {
    run();
  } catch (error) {
    if (error instanceof EnvValidationError) return error.issues;
    throw error;
  }
  throw new Error('expected an EnvValidationError');
}

describe('validateEnv', () => {
  const schema = z.object({ PORT: envPort().default(4000), NAME: z.string() });

  it('returns typed values and applies defaults', () => {
    expect(validateEnv(schema, { NAME: 'api' })).toEqual({ PORT: 4000, NAME: 'api' });
    expect(validateEnv(schema, { NAME: 'api', PORT: '4100' })).toEqual({ PORT: 4100, NAME: 'api' });
  });

  it('treats an empty value as unset, as a `NAME=` line in a .env file means', () => {
    expect(validateEnv(schema, { NAME: 'api', PORT: '' })).toEqual({ PORT: 4000, NAME: 'api' });
    expect(issuesOf(() => validateEnv(schema, { NAME: '' }))).toEqual([
      { variable: 'NAME', message: 'is required' },
    ]);
  });

  it('reads only the variables the schema declares', () => {
    const config = validateEnv(schema, { NAME: 'api', PATH: '/usr/bin', HOME: '/home/dev' });
    expect(Object.keys(config).sort()).toEqual(['NAME', 'PORT']);
  });

  it('freezes the result, including lists', () => {
    const config = validateEnv(z.object({ HOSTS: envList() }), { HOSTS: 'a,b' });
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.HOSTS)).toBe(true);
  });

  it('reports every invalid variable at once, sorted by name', () => {
    const issues = issuesOf(() => validateEnv(schema, { PORT: 'eighty' }));
    expect(issues).toEqual([
      { variable: 'NAME', message: 'is required' },
      { variable: 'PORT', message: 'must be a whole number from 1 to 65535' },
    ]);
  });

  it('puts every issue in the error message, one variable per line', () => {
    expect(() => validateEnv(schema, { PORT: '0' })).toThrow(
      'Invalid environment configuration:\n  NAME: is required\n  PORT: must be a whole number from 1 to 65535',
    );
  });

  it('never repeats a value in the error, because values can be secrets', () => {
    const secretSchema = z.object({
      PASSWORD: envSecret({ minLength: 32 }),
      DATABASE_URL: envUrl({ protocols: ['postgres'] }),
      KEY: envHex({ minBytes: 32 }),
    });
    const source = {
      PASSWORD: 'hunter2-hunter2',
      DATABASE_URL: 'mysql://admin:topsecret@db.internal/app',
      KEY: 'not-hex-secretvalue',
    };
    let message = '';
    try {
      validateEnv(secretSchema, source);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('PASSWORD');
    for (const value of ['hunter2', 'topsecret', 'db.internal', 'secretvalue']) {
      expect(message).not.toContain(value);
    }
  });

  it('reports a rule spanning several variables under the path it names, or under *', () => {
    const ports = z
      .object({ A_PORT: envPort(), B_PORT: envPort() })
      .refine((c) => c.A_PORT !== c.B_PORT, { error: 'must differ from A_PORT', path: ['B_PORT'] })
      .refine((c) => c.A_PORT + c.B_PORT !== 3, { error: 'must not add up to 3' });
    expect(issuesOf(() => validateEnv(ports, { A_PORT: '7', B_PORT: '7' }))).toEqual([
      { variable: 'B_PORT', message: 'must differ from A_PORT' },
    ]);
    expect(issuesOf(() => validateEnv(ports, { A_PORT: '1', B_PORT: '2' }))).toEqual([
      { variable: '*', message: 'must not add up to 3' },
    ]);
  });

  it('keeps distinct problems of one variable and reports a repeated one once', () => {
    const code = z.object({
      CODE: z
        .string()
        .min(5, { error: 'is too short' })
        .regex(/^a/, { error: 'must start with a' })
        .regex(/^a/, { error: 'must start with a' }),
    });
    expect(issuesOf(() => validateEnv(code, { CODE: 'b' }))).toEqual([
      { variable: 'CODE', message: 'is too short' },
      { variable: 'CODE', message: 'must start with a' },
    ]);
  });

  it('names the item of a list that is invalid', () => {
    const origins = z.object({ ORIGINS: envList(envUrl({ protocols: ['http', 'https'] })) });
    expect(
      issuesOf(() => validateEnv(origins, { ORIGINS: 'http://localhost:5173, ftp://files' })),
    ).toEqual([
      { variable: 'ORIGINS', message: 'item 2: must be a URL starting with http:// or https://' },
    ]);
  });

  it('exposes the issues as a frozen list', () => {
    let error: unknown;
    try {
      validateEnv(schema, {});
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(EnvValidationError);
    expect((error as EnvValidationError).name).toBe('EnvValidationError');
    expect(Object.isFrozen((error as EnvValidationError).issues)).toBe(true);
  });
});

describe('envPort', () => {
  const schema = envPort();

  it.each([
    ['1', 1],
    ['80', 80],
    ['5432', 5432],
    ['65535', 65_535],
  ])('accepts %s', (input, expected) => {
    expect(schema.parse(input)).toBe(expected);
  });

  it.each(['0', '65536', '99999', '080', '80.5', ' 80', '80 ', '-1', '0x10', '1e3', 'eighty'])(
    'rejects %j',
    (input) => {
      expect(schema.safeParse(input).success).toBe(false);
    },
  );
});

describe('envInteger', () => {
  const schema = envInteger({ min: 0, max: 60_000 });

  it.each([
    ['0', 0],
    ['7', 7],
    ['25000', 25_000],
    ['60000', 60_000],
  ])('accepts %s', (input, expected) => {
    expect(schema.parse(input)).toBe(expected);
  });

  it.each(['-1', '60001', '007', '1.5', ' 1', '1 ', '0x10', '1e3', 'ten', '-0'])(
    'rejects %j',
    (input) => {
      expect(schema.safeParse(input).success).toBe(false);
    },
  );

  it('accepts negative bounds and names the range in its message', () => {
    const signed = envInteger({ min: -5, max: 5 });
    expect(signed.parse('-5')).toBe(-5);
    expect(issuesOf(() => validateEnv(z.object({ N: signed }), { N: '6' }))).toEqual([
      { variable: 'N', message: 'must be a whole number from -5 to 5' },
    ]);
  });

  it('refuses an empty range', () => {
    expect(() => envInteger({ min: 2, max: 1 })).toThrow(RangeError);
  });
});

describe('envUrl', () => {
  const postgres = envUrl({ protocols: ['postgres', 'postgresql'] });

  it('accepts a URL with an allowed protocol and returns it unchanged', () => {
    const url = 'postgres://sb_runtime:local@localhost:5432/storebuilder';
    expect(postgres.parse(url)).toBe(url);
    expect(postgres.safeParse('postgresql://localhost/storebuilder').success).toBe(true);
  });

  it('rejects other protocols, a protocol prefix, and text that is not a URL', () => {
    for (const input of [
      'http://localhost:5432',
      'postgresx://localhost',
      'postgres:storebuilder',
      'localhost:5432',
      'not a url',
    ]) {
      const result = postgres.safeParse(input);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(
        'must be a URL starting with postgres:// or postgresql://',
      );
    }
  });

  it('requires at least one protocol', () => {
    expect(() => envUrl({ protocols: [] })).toThrow('envUrl needs at least one protocol');
  });
});

describe('envList', () => {
  it('splits on commas, trims, and drops empty items', () => {
    expect(envList().parse(' a, b,,c ,')).toEqual(['a', 'b', 'c']);
  });

  it('validates each item with the given schema', () => {
    const ports = envList(envPort());
    expect(ports.parse('80,443')).toEqual([80, 443]);
    expect(ports.safeParse('80,http').success).toBe(false);
  });
});

describe('envSecret', () => {
  it('requires a minimum length', () => {
    const secret = envSecret({ minLength: 16 });
    expect(secret.parse('0123456789abcdef')).toBe('0123456789abcdef');
    expect(secret.safeParse('0123456789abcde').error?.issues[0]?.message).toBe(
      'must be at least 16 characters',
    );
  });
});

describe('envHex', () => {
  const key = envHex({ minBytes: 4 });

  it('accepts hexadecimal of at least the given number of bytes, in either case', () => {
    expect(key.parse('deadBEEF')).toBe('deadBEEF');
    expect(key.parse('00112233445566')).toBe('00112233445566');
  });

  it.each(['deadbee', 'dead', 'xyz12345', '0x deadbeef', 'deadbeef '])('rejects %j', (input) => {
    const result = key.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      'must be hexadecimal, at least 4 bytes (8 digits)',
    );
  });
});
