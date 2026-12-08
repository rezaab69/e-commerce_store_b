import { encodeTypeId, ID_PREFIXES, manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { FlagAdmin } from '../application/flag-admin.ts';
import { memoryFlags } from '../test-support/memory-flags.ts';
import { FLAGS_USAGE, runFlagsCommand } from './flags-command.ts';

const storeA = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const storeB = '0193c0a0-0000-7000-8000-00000000000b' as Uuid;

function setup() {
  const repository = memoryFlags();
  const admin = new FlagAdmin(repository, manualClock('2026-12-08T10:00:00Z'), () =>
    Promise.resolve(),
  );
  const printed: string[] = [];
  const run = (...args: string[]) =>
    runFlagsCommand(args, { admin, operator: 'ops', print: (line) => printed.push(line) });
  return { run, printed, repository };
}

describe('pnpm flags', () => {
  it('creates, targets, switches and lists a flag', async () => {
    const { run, printed } = setup();

    expect(await run('set', 'new_checkout', '--description', 'New checkout', '--staff')).toBe(0);
    expect(
      await run('set', 'new_checkout', '--on', '--stores', encodeTypeId(ID_PREFIXES.store, storeA)),
    ).toBe(0);
    expect(await run('set', 'new_checkout', '--percentage', '10')).toBe(0);
    printed.length = 0;
    expect(await run('list')).toBe(0);

    expect(printed).toEqual([
      'on   new_checkout  1 store(s), 10% of stores, staff  — New checkout',
    ]);
  });

  it('turns a flag on for everyone, or for nobody but its listed stores', async () => {
    const { run, repository } = setup();
    await run('set', 'new_checkout', '--description', 'x', '--on', '--staff');

    await run('set', 'new_checkout', '--everyone');
    expect(repository.flags.get('new_checkout')?.rules).toBeNull();

    await run('set', 'new_checkout', '--stores', `${storeA},${storeB}`);
    expect(repository.flags.get('new_checkout')?.rules).toEqual({ stores: [storeA, storeB] });

    await run('set', 'new_checkout', '--stores', 'none', '--no-staff');
    expect(repository.flags.get('new_checkout')?.rules).toEqual({});
  });

  it('refuses bad options and explains a refused change', async () => {
    const { run, printed } = setup();

    expect(await run('set', 'new_checkout', '--percentage', '150')).toBe(2);
    expect(await run('set', 'new_checkout', '--stores', 'prod_1')).toBe(2);
    expect(await run('set', 'new_checkout', '--everyone', '--staff')).toBe(2);
    expect(await run('set', 'new_checkout', '--loud')).toBe(2);
    expect(await run('set', 'new_checkout', '--on')).toBe(1);

    expect(printed).toEqual([
      '--percentage needs a whole number from 0 to 100',
      '--stores: not a store id in prod_1',
      '--everyone cannot be combined with audiences',
      'Unknown option --loud',
      'description: A new flag needs a description.',
    ]);
  });

  it('removes a flag, and prints the usage for anything else', async () => {
    const { run, printed } = setup();
    await run('set', 'new_checkout', '--description', 'x');
    printed.length = 0;

    expect(await run('remove', 'new_checkout')).toBe(0);
    expect(await run('remove', 'new_checkout')).toBe(1);
    expect(await run('list')).toBe(0);
    expect(await run('switch')).toBe(2);

    expect(printed).toEqual([
      'Removed new_checkout.',
      'No flag new_checkout.',
      'No feature flags.',
      FLAGS_USAGE,
    ]);
  });
});
