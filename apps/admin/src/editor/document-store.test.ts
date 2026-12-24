import { beforeEach, describe, expect, it } from 'vitest';

import {
  createEditorStore,
  type EditorStore,
  HISTORY_MAX,
  isDirty,
  RUN_PAUSE_MS,
} from './document-store.ts';

const DOCUMENT = { sections: { hero: { type: 'hero' } }, order: ['hero'] };
const hide = [{ op: 'add', path: '/sections/hero/disabled', value: true }] as const;

let store: EditorStore;
const state = () => store.getState();
const index = () => state().parts.index;

beforeEach(() => {
  store = createEditorStore();
  state().load('index', DOCUMENT, 3);
});

describe('the document store (P5.1.5)', () => {
  it('makes a change, undoes and redoes it, and keeps what the API lacks', () => {
    expect(isDirty(state())).toBe(false);
    expect(state().change('index', hide)).toBe(true);
    expect(index()?.document).toMatchObject({ sections: { hero: { disabled: true } } });
    expect(index()?.unsaved).toEqual([hide]);
    expect(isDirty(state())).toBe(true);

    state().undo();
    expect(index()?.document).toEqual(DOCUMENT);
    expect(index()?.unsaved).toEqual([hide, [{ op: 'remove', path: '/sections/hero/disabled' }]]);
    expect(state().undo()).toBeNull();
    expect(state().redo()).toBe('index');
    expect(index()?.document).toMatchObject({ sections: { hero: { disabled: true } } });
    expect(state().redo()).toBeNull();
    expect(state().done).toHaveLength(1);
  });

  it('forgets what was undone once something else is changed', () => {
    state().change('index', hide);
    state().undo();
    state().change('index', [{ op: 'add', path: '/order/-', value: 'x' }]);
    expect(state().undone).toEqual([]);
  });

  it('refuses a change that does not fit, whole', () => {
    expect(state().change('index', [...hide, { op: 'remove', path: '/nothing' }])).toBe(false);
    expect(state().change('product', hide)).toBe(false);
    expect(index()).toEqual({
      document: DOCUMENT,
      base: DOCUMENT,
      version: 3,
      unsaved: [],
      running: false,
    });
  });

  it('keeps the changes made while others were being saved', () => {
    state().change('index', hide);
    const sending = index()?.unsaved.length ?? 0;
    const show = [{ op: 'replace', path: '/sections/hero/disabled', value: false }] as const;
    state().change('index', show);
    state().saved('index', sending, 4, DOCUMENT);
    expect(index()).toMatchObject({ version: 4, unsaved: [show] });
  });

  it('takes a newer answer of the API, unless it holds changes of its own', () => {
    state().change('index', hide);
    state().load('index', { sections: {}, order: [] }, 5);
    expect(index()?.version).toBe(3);

    state().saved('index', 1, 4, index()?.document);
    state().load('index', DOCUMENT, 4);
    expect(state().done).toHaveLength(1);
    state().load('index', { sections: {}, order: [] }, 5);
    expect(index()).toMatchObject({ document: { sections: {}, order: [] }, version: 5 });
    expect(index()?.unsaved).toEqual([]);
    expect(state().done).toEqual([]);
  });

  it('takes the API’s state in place of its own changes when told to', () => {
    state().change('index', hide);
    state().reset('index', DOCUMENT, 7);
    expect(index()).toEqual({
      document: DOCUMENT,
      base: DOCUMENT,
      version: 7,
      unsaved: [],
      running: false,
    });
    expect(state().done).toEqual([]);
  });

  it('makes one change of a run, such as typing in a field, until it pauses', () => {
    let time = 0;
    store = createEditorStore(() => time);
    state().load('index', DOCUMENT, 3);
    const type = (name: string, run = 'name') =>
      state().change('index', [{ op: 'add', path: '/sections/hero/name', value: name }], run);
    for (const name of ['H', 'He', 'Hey']) {
      time += RUN_PAUSE_MS;
      type(name);
    }
    expect(state().done).toHaveLength(1);
    expect(index()?.running).toBe(true);
    // Each is still a change to save.
    expect(index()?.unsaved).toHaveLength(3);

    time += RUN_PAUSE_MS + 1;
    type('Hey you');
    expect(state().done).toHaveLength(2);
    state().undo();
    expect(index()?.document).toMatchObject({ sections: { hero: { name: 'Hey' } } });
    expect(index()?.running).toBe(false);
    state().undo();
    expect(index()?.document).toEqual(DOCUMENT);
    state().redo();
    expect(index()?.document).toMatchObject({ sections: { hero: { name: 'Hey' } } });

    // Another field, and the same one after something else was changed.
    type('a', 'other');
    type('b');
    state().change('index', hide);
    type('c');
    expect(state().done).toHaveLength(5);
  });

  describe('with changes that someone else saved first (P5.4.6)', () => {
    const rename = [{ op: 'add', path: '/sections/hero/name', value: 'Ours' }] as const;
    const swap = [{ op: 'add', path: '/order/-', value: 'ours' }] as const;

    it('puts its own on top where they do not meet', () => {
      state().change('index', hide);
      state().change('index', rename);
      const theirs = {
        sections: { hero: { type: 'hero' }, new: { type: 'text' } },
        order: ['new'],
      };
      expect(state().rebase('index', theirs, 9)).toBe(true);
      expect(index()).toMatchObject({
        document: {
          sections: { hero: { disabled: true, name: 'Ours' }, new: { type: 'text' } },
          order: ['new'],
        },
        base: theirs,
        version: 9,
        unsaved: [hide, rename],
      });
      // Its own changes can still be undone, and theirs stay.
      state().undo();
      state().undo();
      expect(index()?.document).toEqual(theirs);
    });

    it('does nothing where both changed the same place', () => {
      state().change('index', rename);
      const before = index();
      for (const theirs of [
        { ...DOCUMENT, sections: { hero: { type: 'hero', name: 'Theirs' } } },
        { ...DOCUMENT, sections: {} },
      ]) {
        expect(state().rebase('index', theirs, 4)).toBe(false);
      }
      expect(index()).toBe(before);
      state().change('index', swap);
      expect(state().rebase('index', { ...DOCUMENT, order: [] }, 4)).toBe(false);
      expect(state().rebase('product', DOCUMENT, 4)).toBe(false);
    });

    it('keeps of the history what does not undo theirs', () => {
      state().change('index', hide);
      state().change('index', swap);
      state().change('index', rename);
      state().saved('index', 3, 4, index()?.document);
      const theirs = {
        sections: { hero: { type: 'hero', disabled: true, name: 'Ours' } },
        order: ['ours', 'hero'],
      };
      state().load('index', theirs, 5);
      expect(index()).toMatchObject({ document: theirs, version: 5, unsaved: [] });
      expect(state().done.map(({ patch }) => patch)).toEqual([rename]);
      state().undo();
      state().load('index', theirs, 5);
      expect(state().undone).toHaveLength(1);
    });

    it('keeps the whole history when only the version is another, as after a publish', () => {
      state().change('index', hide);
      state().saved('index', 1, 4, index()?.document);
      state().load('index', index()?.document, 6);
      expect(index()?.version).toBe(6);
      expect(state().done).toHaveLength(1);
    });
  });

  it('bounds the history', () => {
    for (let turn = 0; turn < HISTORY_MAX + 5; turn += 1) state().change('index', hide);
    expect(state().done).toHaveLength(HISTORY_MAX);
  });

  it('keeps the selection while the page still shows it', () => {
    const header = { template: 'group.header', sectionId: 'header', blockId: null };
    state().select(header);
    state().show({ path: '/products/desk', template: 'product' });
    expect(state().selection).toEqual(header);
    state().select({ template: 'product', sectionId: 'main', blockId: null });
    state().show({ path: '/', template: 'index' });
    expect(state().selection).toBeNull();
  });
});
