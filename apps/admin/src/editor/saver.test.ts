import type { JsonPatch } from '@sb/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createEditorStore, type EditorStore } from './document-store.ts';
import { createSaver, type SaverOptions } from './saver.ts';

const add = (value: string): JsonPatch => [{ op: 'add', path: '/order/-', value }];

let editor: EditorStore;
const onSaved = vi.fn<(part: string) => void>();
const save = vi.fn<SaverOptions['save']>();
const unsaved = (part = 'index') => editor.getState().parts[part]?.unsaved.length;

beforeEach(() => {
  onSaved.mockReset();
  save.mockReset().mockImplementation((_, version) => Promise.resolve(version + 1));
  editor = createEditorStore();
  editor.getState().load('index', { order: [] }, 1);
  editor.getState().load('product', { order: [] }, 1);
});

describe('saving the editor’s changes', () => {
  it('sends changes in order, one request at a time, each at the version of the last', async () => {
    createSaver({ editor, save }).start(onSaved);
    editor.getState().change('index', add('a'));
    // Made while the first is on its way: sent together, after it.
    editor.getState().change('index', add('b'));
    editor.getState().change('index', add('c'));
    expect(save).toHaveBeenCalledTimes(1);

    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalledExactlyOnceWith('index');
    });
    expect(save.mock.calls).toEqual([
      ['index', 1, add('a')],
      ['index', 2, [...add('b'), ...add('c')]],
    ]);
    expect(unsaved()).toBe(0);
  });

  it('never cuts a change in two', async () => {
    const large = (name: string) => Array.from({ length: 120 }, () => add(name)).flat();
    editor.getState().change('index', large('a'));
    editor.getState().change('index', large('b'));
    createSaver({ editor, save }).start(onSaved);
    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(save.mock.calls.map(([, , patch]) => patch.length)).toEqual([120, 120]);
  });

  it('keeps what failed until it is tried again, and goes on with other parts', async () => {
    const saver = createSaver({ editor, save });
    saver.start(onSaved);
    const failure = new Error('offline');
    save.mockRejectedValueOnce(failure);
    editor.getState().change('index', add('a'));
    await vi.waitFor(() => {
      expect(saver.state.getState().failures).toEqual({ index: failure });
    });
    editor.getState().change('index', add('b'));
    editor.getState().change('product', add('c'));
    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalledExactlyOnceWith('product');
    });
    expect(unsaved()).toBe(2);

    saver.retry('index');
    expect(saver.state.getState().failures).toEqual({});
    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith('index');
    });
    expect(save).toHaveBeenLastCalledWith('index', 1, [...add('a'), ...add('b')]);
  });

  it('stops', () => {
    createSaver({ editor, save }).start(onSaved)();
    editor.getState().change('index', add('a'));
    expect(save).not.toHaveBeenCalled();
  });
});
