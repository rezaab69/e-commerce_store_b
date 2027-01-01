import type { EditorMessage } from '@sb/contracts/editor-bridge';
import { describe, expect, it } from 'vitest';

import { createEditorStore } from './document-store.ts';
import {
  followStyles,
  inheritedRules,
  setOf,
  setStyle,
  styleChange,
  styleOf,
  stylePath,
} from './style-changes.ts';

const DOCUMENT = {
  schemaVersion: 1,
  sections: {
    main: {
      type: 'hero',
      blocks: { one: { type: 'slide' }, two: { type: 'slide', locked: true } },
      blockOrder: ['one', 'two'],
    },
  },
  order: ['main'],
};
const block = (blockId: string | null) => ({ template: 'index', sectionId: 'main', blockId });

function opened() {
  const editor = createEditorStore();
  editor.getState().load('index', DOCUMENT, 1);
  const sent: EditorMessage[] = [];
  const stop = followStyles(editor, (message) => sent.push(message));
  return { editor, sent, stop };
}
const documentOf = (editor: ReturnType<typeof createEditorStore>) =>
  editor.getState().parts.index?.document;

describe('changing the look of an element', () => {
  it('makes one change of several values, and shows it at once', () => {
    const { editor, sent } = opened();
    expect(
      setStyle(editor, block('one'), [
        [['base', 'offsetX'], '8px'],
        [['base', 'offsetY'], '4px'],
      ]),
    ).toBe(true);
    const style = { base: { offsetX: '8px', offsetY: '4px' } };
    expect(styleOf(documentOf(editor), block('one'))).toEqual(style);
    expect(sent).toEqual([{ type: 'style', target: block('one'), style }]);

    editor.getState().undo();
    expect(styleOf(documentOf(editor), block('one'))).toBeNull();
    expect(sent.at(-1)).toEqual({ type: 'style', target: block('one'), style: null });
  });

  it('leaves nothing behind when the last value goes, and says when nothing changes', () => {
    const { editor } = opened();
    const path = stylePath('@headings', 'mobile', 'fontSize');
    setStyle(editor, block(null), [[path, '20px']]);
    expect(styleOf(documentOf(editor), block(null))).toEqual({
      parts: { '@headings': { mobile: { fontSize: '20px' } } },
    });
    setStyle(editor, block(null), [[path, undefined]]);
    expect(styleOf(documentOf(editor), block(null))).toBeNull();
    expect(setStyle(editor, block(null), [[path, undefined]])).toBe(false);
  });

  it('changes nothing that is locked, or gone', () => {
    const values = [[['base', 'gap'], '4px']] as const;
    expect(styleChange(DOCUMENT, block('two'), values)).toBeNull();
    expect(styleChange(DOCUMENT, block('three'), values)).toBeNull();
    expect(styleChange(null, block('one'), values)).toBeNull();
  });

  it('says nothing to the preview of an element that is gone, nor once it is stopped', () => {
    const { editor, sent, stop } = opened();
    setStyle(editor, block('one'), [[['base', 'gap'], '4px']]);
    editor.getState().change('index', [
      { op: 'remove', path: '/sections/main/blocks/one' },
      { op: 'replace', path: '/sections/main/blockOrder', value: ['two'] },
    ]);
    expect(sent).toHaveLength(1);
    stop();
    editor.getState().undo();
    expect(sent).toHaveLength(1);
  });
});

it('a narrower screen takes over what the wider ones say', () => {
  const set = setOf(
    { base: { gap: '1px', width: '50%' }, tablet: { gap: '2px' }, mobile: { gap: '3px' }, css: '' },
    null,
  );
  expect(inheritedRules(set, 'base')).toEqual({});
  expect(inheritedRules(set, 'tablet')).toEqual({ gap: '1px', width: '50%' });
  expect(inheritedRules(set, 'mobile')).toEqual({ gap: '2px', width: '50%' });
  expect(inheritedRules(set, 'hover')).toEqual({ gap: '1px', width: '50%' });
  expect(setOf(null, null)).toEqual({});
  expect(setOf({ parts: 1 }, '@text')).toEqual({});
});
