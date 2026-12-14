import { PUBLISHABLE_KEYS_MAX } from '@sb/contracts';
import { createUuidV7Generator, manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { PublishableKeyRecord } from './ports.ts';
import { PublishableKeys } from './publishable-keys.ts';

const storeA = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const storeB = '0193c0a0-0000-7000-8000-00000000000b' as Uuid;

function setup() {
  const clock = manualClock('2026-12-14T12:00:00Z');
  const stored: PublishableKeyRecord[] = [];
  const forgotten: string[] = [];
  let created = 0;
  const keys = new PublishableKeys({
    clock,
    ids: createUuidV7Generator(),
    createKey: () => `pk_${String((created += 1))}`,
    forget: (key) => {
      forgotten.push(key);
      return Promise.resolve();
    },
    keys: {
      lock: () => Promise.resolve(),
      list: (storeId) => Promise.resolve(stored.filter((key) => key.storeId === storeId)),
      insert: (key) => {
        stored.push(key);
        return Promise.resolve();
      },
      delete: (storeId, id) => {
        const index = stored.findIndex((key) => key.storeId === storeId && key.id === id);
        return Promise.resolve(index === -1 ? null : (stored.splice(index, 1)[0] ?? null));
      },
    },
  });
  return { keys, stored, forgotten };
}

describe('publishable keys', () => {
  it('are created with each origin once', async () => {
    const { keys, stored } = setup();

    const created = await keys.create(storeA, {
      name: 'Web',
      allowedOrigins: ['https://a.example', 'https://a.example'],
    });

    expect(created).toMatchObject({
      ok: true,
      value: { name: 'Web', key: 'pk_1', allowedOrigins: ['https://a.example'] },
    });
    expect(stored).toHaveLength(1);
  });

  it('are limited per store', async () => {
    const { keys } = setup();
    const create = (storeId: Uuid) => keys.create(storeId, { name: 'Web', allowedOrigins: [] });
    for (let n = 0; n < PUBLISHABLE_KEYS_MAX; n += 1) await create(storeA);

    expect(await create(storeA)).toMatchObject({ ok: false, error: { code: 'conflict' } });
    expect((await create(storeB)).ok).toBe(true);
  });

  it('are forgotten everywhere when deleted, and never by another store', async () => {
    const { keys, forgotten } = setup();
    const created = await keys.create(storeA, { name: 'Web', allowedOrigins: [] });
    if (!created.ok) throw new Error('not created');

    expect(await keys.delete(storeB, created.value.id)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(forgotten).toEqual([]);
    expect((await keys.delete(storeA, created.value.id)).ok).toBe(true);
    expect(forgotten).toEqual(['pk_1']);
  });
});
