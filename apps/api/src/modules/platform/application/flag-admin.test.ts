import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { memoryFlags } from '../test-support/memory-flags.ts';
import { FlagAdmin } from './flag-admin.ts';
import { FLAGS_TOPIC } from './flag-definitions.ts';

const storeA = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;

function setup() {
  const repository = memoryFlags();
  const published: string[] = [];
  const admin = new FlagAdmin(repository, manualClock('2026-12-08T10:00:00Z'), (topic, key) => {
    published.push(`${topic} ${key}`);
    return Promise.resolve();
  });
  return { admin, repository, published };
}

describe('FlagAdmin', () => {
  it('creates a flag off, with its description, and audits it', async () => {
    const { admin, repository, published } = setup();

    const created = await admin.set({
      key: 'new_checkout',
      description: 'New checkout',
      operator: 'ops',
    });

    expect(created.ok && created.value).toMatchObject({ enabled: false, rules: null });
    expect(repository.audit).toEqual([
      {
        action: 'feature_flag.created',
        summary: { key: 'new_checkout', enabled: false, rules: null, operator: 'ops' },
      },
    ]);
    expect(published).toEqual([`${FLAGS_TOPIC} *`]);
  });

  it('changes what it is told and keeps the rest', async () => {
    const { admin, repository } = setup();
    await admin.set({
      key: 'new_checkout',
      description: 'New checkout',
      rules: { staff: true },
      operator: 'ops',
    });

    const changed = await admin.set({ key: 'new_checkout', enabled: true, operator: 'ops' });

    expect(changed.ok && changed.value).toMatchObject({
      description: 'New checkout',
      enabled: true,
      rules: { staff: true },
    });
    expect(repository.audit.map(({ action }) => action)).toEqual([
      'feature_flag.created',
      'feature_flag.changed',
    ]);
  });

  it('refuses a bad key, a new flag without description and rules outside the schema', async () => {
    const { admin, repository, published } = setup();

    const results = await Promise.all([
      admin.set({ key: 'New Checkout', description: 'x', operator: 'ops' }),
      admin.set({ key: 'new_checkout', operator: 'ops' }),
      admin.set({
        key: 'new_checkout',
        description: 'x',
        rules: { percentage: 101 },
        operator: 'ops',
      }),
    ]);

    expect(results.map((result) => (result.ok ? 'ok' : result.error.issues[0]?.path))).toEqual([
      'key',
      'description',
      'rules',
    ]);
    expect(repository.flags.size).toBe(0);
    expect(published).toEqual([]);
  });

  it('removes a released flag, audited, and says when there was none', async () => {
    const { admin, repository } = setup();
    await admin.set({
      key: 'new_checkout',
      description: 'x',
      rules: { stores: [storeA] },
      operator: 'ops',
    });

    expect(await admin.remove('new_checkout', 'ops')).toBe(true);
    expect(await admin.remove('new_checkout', 'ops')).toBe(false);
    expect(await admin.list()).toEqual([]);
    expect(repository.audit.at(-1)?.action).toBe('feature_flag.removed');
  });

  it('shows stored rules that do not fit the schema as invalid', async () => {
    const { admin, repository } = setup();
    await admin.set({ key: 'new_checkout', description: 'x', operator: 'ops' });
    const flag = repository.flags.get('new_checkout');
    if (flag !== undefined)
      repository.flags.set('new_checkout', { ...flag, rules: { everyone: 1 } });

    expect((await admin.list())[0]?.rules).toBe('invalid');
  });
});
