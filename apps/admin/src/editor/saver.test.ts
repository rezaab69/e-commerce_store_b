import type { JsonPatch } from '@sb/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEditorStore, type EditorStore } from './document-store.ts';
import { createSaver, SAVE_DELAY_MS, type SaverOptions } from './saver.ts';

const add = (value: string): JsonPatch => [{ op: 'add', path: '/order/-', value }];

/** What the API answers; its document is what the editor has, as far as the saver goes. */
const answer = (version: number) => ({ document: { order: [] }, version });

let editor: EditorStore;
const onSaved = vi.fn<(part: string) => void>();
const save = vi.fn<SaverOptions['save']>();
const unsaved = (part = 'index') => editor.getState().parts[part]?.unsaved.length;

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  onSaved.mockReset();
  save.mockReset().mockImplementation((_, version) => Promise.resolve(answer(version + 1)));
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
    vi.useFakeTimers();
    const stop = createSaver({ editor, save }).start(onSaved);
    editor.getState().change('index', add('a'), 'run');
    stop();
    editor.getState().change('index', add('a'));
    vi.runAllTimers();
    expect(save).not.toHaveBeenCalled();
  });

  describe('of a run, such as typing in a field', () => {
    const type = (value: string) =>
      editor.getState().change('index', [{ op: 'add', path: '/title', value }], 'title');
    const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

    beforeEach(() => {
      vi.useFakeTimers();
    });

    it('waits for a pause, then sends only the last value', async () => {
      createSaver({ editor, save }).start(onSaved);
      type('H');
      await wait(SAVE_DELAY_MS - 1);
      type('He');
      await wait(SAVE_DELAY_MS - 1);
      expect(save).not.toHaveBeenCalled();
      await wait(1);
      expect(save.mock.calls).toEqual([['index', 1, [{ op: 'add', path: '/title', value: 'He' }]]]);
      expect(onSaved).toHaveBeenCalledOnce();
    });

    it('goes on while the last pause is being saved', async () => {
      const answers: ((saved: ReturnType<typeof answer>) => void)[] = [];
      save.mockImplementation(
        () =>
          new Promise((resolve) => {
            answers.push(resolve);
          }),
      );
      createSaver({ editor, save }).start(onSaved);
      type('H');
      await wait(SAVE_DELAY_MS);
      type('He');
      answers.shift()?.(answer(2));
      await wait(SAVE_DELAY_MS - 1);
      // Neither saved in the middle of the run, nor said to be saved.
      expect(save).toHaveBeenCalledOnce();
      expect(onSaved).not.toHaveBeenCalled();
      await wait(1);
      expect(save).toHaveBeenLastCalledWith('index', 2, [
        { op: 'add', path: '/title', value: 'He' },
      ]);
      answers.shift()?.(answer(3));
      await wait(0);
      expect(onSaved).toHaveBeenCalledOnce();
    });

    it('ends with any other change', () => {
      createSaver({ editor, save }).start(onSaved);
      type('H');
      editor.getState().change('index', add('a'));
      expect(save).toHaveBeenCalledOnce();
    });
  });

  it('sends its changes again on top of what someone else saved, a few times', async () => {
    const conflict = new Error('changed elsewhere');
    let theirs = 5;
    const rebased = vi.fn((part: string) => {
      theirs += 1;
      return editor.getState().rebase(part, { order: [], title: 'Theirs' }, theirs);
    });
    const saver = createSaver({ editor, save, rebased });
    saver.start(onSaved);
    save.mockRejectedValueOnce(conflict).mockRejectedValueOnce(conflict);
    editor.getState().change('index', add('a'));
    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalledOnce();
    });
    expect(save.mock.calls.map(([, version]) => version)).toEqual([1, 6, 7]);
    expect(saver.state.getState().failures).toEqual({});

    // Not for ever, and not when the changes meet.
    save.mockRejectedValue(conflict);
    editor.getState().change('index', add('b'));
    await vi.waitFor(() => {
      expect(saver.state.getState().failures).toEqual({ index: conflict });
    });
    expect(save).toHaveBeenCalledTimes(3 + 4);
    rebased.mockReturnValue(false);
    editor.getState().change('product', add('c'));
    await vi.waitFor(() => {
      expect(saver.state.getState().failures).toHaveProperty('product');
    });
    expect(save).toHaveBeenCalledTimes(3 + 4 + 1);
  });

  it('settles: what waits for a pause is sent, and it resolves once all has been', async () => {
    const saver = createSaver({ editor, save });
    saver.start(onSaved);
    editor.getState().change('index', add('a'), 'run');
    editor.getState().change('product', add('b'));
    await saver.settle();
    expect(save).toHaveBeenCalledTimes(2);
    expect([unsaved(), unsaved('product')]).toEqual([0, 0]);

    save.mockRejectedValue(new Error('offline'));
    editor.getState().change('index', add('c'));
    await saver.settle();
    expect(saver.state.getState().failures).toHaveProperty('index');
    expect(unsaved()).toBe(1);
  });

  it('tries what the API refused again with the change that may put it right', async () => {
    const refusal = new Error('too long');
    const saver = createSaver({ editor, save, refused: (error) => error === refusal });
    saver.start(onSaved);
    save.mockRejectedValueOnce(refusal);
    editor.getState().change('index', [{ op: 'add', path: '/title', value: 'Too long' }]);
    await vi.waitFor(() => {
      expect(saver.state.getState().failures).toEqual({ index: refusal });
    });
    editor.getState().change('index', [{ op: 'add', path: '/title', value: 'Fine' }]);
    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalledOnce();
    });
    expect(saver.state.getState().failures).toEqual({});
    expect(save).toHaveBeenLastCalledWith('index', 1, [
      { op: 'add', path: '/title', value: 'Fine' },
    ]);
  });

  it('tries again at once when it was put right before the refusal came', async () => {
    const saver = createSaver({ editor, save, refused: () => true });
    saver.start(onSaved);
    save.mockRejectedValueOnce(new Error('too long'));
    editor.getState().change('index', [{ op: 'add', path: '/title', value: 'Too long' }]);
    editor.getState().change('index', [{ op: 'add', path: '/title', value: 'Fine' }]);
    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalledOnce();
    });
    expect(saver.state.getState().failures).toEqual({});
    expect(save).toHaveBeenCalledTimes(2);

    save.mockRejectedValue(new Error('still wrong'));
    editor.getState().change('index', add('a'));
    await vi.waitFor(() => {
      expect(saver.state.getState().failures).toHaveProperty('index');
    });
    expect(save).toHaveBeenCalledTimes(3);
  });
});
