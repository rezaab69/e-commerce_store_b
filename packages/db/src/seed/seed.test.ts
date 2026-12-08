import { InvariantError } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { SystemDatabase } from '../system.ts';
import { defineSeed, runSeeds, SEED_EPOCH, type SeedStep } from './seed.ts';

// The steps below never touch the database: any use of it fails the test.
const db: SystemDatabase = new Proxy(Object.create(null) as SystemDatabase, {
  get: (_target, property) => {
    throw new Error(`the database was used: ${String(property)}`);
  },
});

/** A step that records two ids and the time it saw. */
function recording(name: string, into: Map<string, string[]>): SeedStep {
  return defineSeed({
    name,
    run: ({ ids, clock }) => {
      into.set(name, [ids.next(), ids.next(), clock.now().toISOString()]);
      return Promise.resolve();
    },
  });
}

describe('runSeeds', () => {
  it('runs the steps in order and gives each the same ids on every run', async () => {
    const first = new Map<string, string[]>();
    const second = new Map<string, string[]>();

    await expect(runSeeds([recording('a', first), recording('b', first)], db)).resolves.toEqual([
      'a',
      'b',
    ]);
    await runSeeds([recording('a', second), recording('b', second)], db);

    expect(second).toEqual(first);
    expect(first.get('a')?.[2]).toBe(SEED_EPOCH);
    expect(first.get('a')?.[0]).not.toBe(first.get('b')?.[0]);
  });

  it("does not shift a step's ids when other steps are added", async () => {
    const alone = new Map<string, string[]>();
    const after = new Map<string, string[]>();

    await runSeeds([recording('b', alone)], db);
    await runSeeds([recording('a', after), recording('b', after)], db);

    expect(after.get('b')).toEqual(alone.get('b'));
  });

  it('refuses two steps with the same name', async () => {
    await expect(
      runSeeds([recording('a', new Map()), recording('a', new Map())], db),
    ).rejects.toThrow(InvariantError);
  });
});

describe('defineSeed', () => {
  it('requires a kebab-case name', () => {
    expect(() => defineSeed({ name: 'Demo Store', run: () => Promise.resolve() })).toThrow(
      InvariantError,
    );
  });
});
