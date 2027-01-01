import { describe, expect, it } from 'vitest';

import { createClipboard, readSections } from './clipboard.ts';

function memory(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  } as unknown as Storage;
}

describe('the clipboard of the editor', () => {
  it('gives another tab of the same store what was copied, and another store nothing', () => {
    const storage = memory();
    const items = [{ type: 'hero', blocks: { a: { type: 'slide' } }, blockOrder: ['a'] }];
    createClipboard('one', storage).copy({ kind: 'sections', items });
    expect(createClipboard('one', storage).read()).toEqual({ kind: 'sections', items });
    expect(createClipboard('two', storage).read()).toBeNull();
  });

  it('keeps blocks and looks apart', () => {
    const clipboard = createClipboard('one', memory());
    clipboard.copy({ kind: 'blocks', items: [{ type: 'slide', settings: { title: 'A' } }] });
    expect(clipboard.readStyle()).toBeNull();
    clipboard.copyStyle({});
    expect(clipboard.readStyle()).toEqual({});
    expect(clipboard.read()?.kind).toBe('blocks');
  });

  it('is nothing when it holds something else', () => {
    const storage = memory();
    const clipboard = createClipboard('one', storage);
    for (const text of [
      '{',
      '1',
      '{"kind":"sections","items":[]}',
      '{"kind":"blocks","items":[1]}',
    ]) {
      storage.setItem('sb.editor.copied.one', text);
      expect(clipboard.read(), text).toBeNull();
    }
    storage.setItem('sb.editor.copied.one', '{"kind":"sections","items":[{"type":1}]}');
    expect(clipboard.read()).toBeNull();
  });

  it('works on this page where the browser keeps nothing', () => {
    const refusing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    const clipboard = createClipboard('one', refusing);
    clipboard.copy({ kind: 'blocks', items: [{ type: 'slide' }] });
    expect(clipboard.read()).toEqual({ kind: 'blocks', items: [{ type: 'slide' }] });
  });
});

it('readSections takes only sections', () => {
  expect(readSections([{ type: 'hero' }])).toEqual([{ type: 'hero' }]);
  expect(readSections([{ settings: {} }])).toBeNull();
});
