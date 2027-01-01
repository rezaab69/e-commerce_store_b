import { SAVED_SECTION_SIZE_MAX, SAVED_SECTIONS_MAX } from '@sb/contracts';
import { manualClock, type Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { type SavedSectionRecord, SavedSections } from './saved-sections.ts';

const uuid = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${String(n).padStart(12, '0')}` as Uuid;
const PROMISE = {
  name: 'Our promise',
  themeSlug: 'base',
  sections: [
    {
      type: 'rich-text',
      style: { base: { gap: '4px' } },
      blocks: { a: { type: 'text' } },
      blockOrder: ['a'],
    },
  ],
};

let saved: SavedSections;

beforeEach(() => {
  const stored = new Map<Uuid, SavedSectionRecord>();
  let next = 100;
  saved = new SavedSections({
    clock: manualClock('2026-12-31T10:00:00.000Z'),
    ids: { next: () => uuid(next++) },
    saved: () => ({
      list: () => Promise.resolve([...stored.values()]),
      find: (id) => Promise.resolve(stored.get(id) ?? null),
      named: (name) =>
        Promise.resolve(
          [...stored.values()].find((it) => it.name.toLowerCase() === name.toLowerCase())?.id ??
            null,
        ),
      count: () => Promise.resolve(stored.size),
      lock: () => Promise.resolve(),
      insert: (it) => Promise.resolve(void stored.set(it.id, it)),
      rename: (id, name) => {
        const known = stored.get(id);
        if (known !== undefined) stored.set(id, { ...known, name });
        return Promise.resolve();
      },
      remove: (id) => Promise.resolve(void stored.delete(id)),
    }),
  });
});

async function keep(name = PROMISE.name): Promise<Uuid> {
  const result = await saved.save(uuid(1), { ...PROMISE, name });
  if (!result.ok) throw new Error(result.error.message);
  return result.value.id;
}

describe('saved sections (THM-018)', () => {
  it('keeps sections as they are, under one name each', async () => {
    const id = await keep();
    expect(await saved.list()).toMatchObject([{ ...PROMISE, id, createdBy: uuid(1) }]);
    expect(await saved.save(null, { ...PROMISE, name: 'OUR PROMISE' })).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'name_taken' } },
    });
  });

  it('refuses what is no section, naming the place in the request', async () => {
    const refused = await saved.save(null, { ...PROMISE, sections: [{ type: 'a' }, { kind: 1 }] });
    expect(refused).toMatchObject({ ok: false, error: { code: 'validation_error' } });
    const errors = refused.ok ? [] : refused.error.issues;
    expect(errors.map(({ path }) => path)).toContain('sections[1].type');
    const large = { type: 'rich-text', settings: { body: 'x'.repeat(SAVED_SECTION_SIZE_MAX) } };
    expect(await saved.save(null, { ...PROMISE, sections: [large] })).toMatchObject({
      error: { issues: [{ path: 'sections', code: 'too_big' }] },
    });
  });

  it('holds the limit of a store', async () => {
    for (let index = 0; index < SAVED_SECTIONS_MAX; index += 1) await keep(String(index));
    expect(await saved.save(null, PROMISE)).toMatchObject({
      error: { meta: { reason: 'saved_section_limit' } },
    });
  });

  it('renames and deletes, and does not find what is gone', async () => {
    const id = await keep();
    await keep('Another');
    expect(await saved.rename(id, 'our promise')).toMatchObject({ value: { name: 'our promise' } });
    expect(await saved.rename(id, 'another')).toMatchObject({
      error: { meta: { reason: 'name_taken' } },
    });
    expect(await saved.delete(id)).toMatchObject({ ok: true });
    expect(await saved.delete(id)).toMatchObject({ error: { code: 'not_found' } });
    expect(await saved.rename(id, 'x')).toMatchObject({ error: { code: 'not_found' } });
  });
});
