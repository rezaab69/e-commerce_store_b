import { applyPatch } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { theme } from '../../test/fixture-theme/theme.tsx';
import {
  type ArrangeChange,
  changeStyle,
  fragmentOf,
  insertBlocks,
  insertSections,
  moveBlockTo,
  removeElements,
  replaceStyle,
  sectionAccepts,
  setAll,
  stepElements,
  topmost,
} from './arrange.ts';
import {
  addBlock,
  changeSetting,
  duplicateElement,
  type ElementRef,
  isLocked,
  moveElement,
  removeElement,
  renameElement,
  setElementHidden,
  setElementLocked,
  type StructureChange,
} from './structure.ts';
import type { TemplateDocument } from './template.ts';
import { validateTemplate } from './validate.ts';

const { manifest } = theme;

function ids(): () => string {
  let last = 0;
  return () => {
    last += 1;
    return `new-${String(last)}`;
  };
}

/** The document after a change, which the server must accept, and which undoing takes back. */
function after(
  document: TemplateDocument,
  change: Pick<ArrangeChange | StructureChange, 'patch'> | null,
  key = 'index',
): TemplateDocument {
  if (change === null) throw new Error('Refused');
  const applied = applyPatch(document, change.patch);
  if (!applied.ok) throw new Error(JSON.stringify(applied.error));
  const undone = applyPatch(applied.value.document, applied.value.inverse);
  expect(undone.ok && undone.value.document).toEqual(document);
  const valid = validateTemplate(applied.value.document, manifest, { key });
  if (!valid.ok) throw new Error(JSON.stringify(valid.error));
  return valid.value;
}

const HOME: TemplateDocument = {
  schemaVersion: 1,
  sections: {
    hero: {
      type: 'hero',
      settings: { height: 85 },
      style: { base: { gap: '4px' } },
      blocks: { title: { type: 'heading' }, shop: { type: 'button', name: 'Shop' } },
      blockOrder: ['title', 'shop'],
    },
    second: { type: 'hero', blocks: { title: { type: 'heading' } }, blockOrder: ['title'] },
    featured: { type: 'featured-collection' },
    text: { type: 'rich-text' },
  },
  order: ['hero', 'second', 'featured', 'text'],
};
const section = (sectionId: string): ElementRef => ({ sectionId, blockId: null });
const block = (sectionId: string, blockId: string): ElementRef => ({ sectionId, blockId });

describe('what is chosen together', () => {
  it('is taken in the order of the page, a section with its blocks', () => {
    const chosen = [
      section('text'),
      block('hero', 'shop'),
      section('hero'),
      block('second', 'title'),
    ];
    expect(topmost(HOME, chosen)).toEqual([
      section('hero'),
      block('second', 'title'),
      section('text'),
    ]);
    expect(topmost(HOME, [section('gone')])).toEqual([]);
  });

  it('is sections or blocks to copy, not both', () => {
    expect(fragmentOf(HOME, [section('text'), section('hero')])).toEqual({
      kind: 'sections',
      items: [HOME.sections.hero, HOME.sections.text],
    });
    expect(fragmentOf(HOME, [block('hero', 'shop')])).toEqual({
      kind: 'blocks',
      items: [{ type: 'button', name: 'Shop' }],
    });
    expect(fragmentOf(HOME, [section('text'), block('hero', 'shop')])).toBeNull();
    expect(fragmentOf(HOME, [])).toBeNull();
  });
});

describe('pasting', () => {
  it('puts sections after another with identifiers of their own, unlocked', () => {
    const { change, left, problem } = insertSections(HOME, manifest, {
      key: 'index',
      items: [{ ...HOME.sections.hero, type: 'hero', locked: true }, { type: 'rich-text' }],
      after: 'hero',
      nextId: ids(),
    });
    expect({ left, problem }).toEqual({ left: 0, problem: null });
    const document = after(HOME, change);
    const [copy = '', text = ''] = change?.elements.map(({ sectionId }) => sectionId) ?? [];
    expect(document.order).toEqual(['hero', copy, text, 'second', 'featured', 'text']);
    expect(document.sections[copy]).toMatchObject({
      settings: { height: 85 },
      style: { base: {} },
    });
    expect(document.sections[copy]).not.toHaveProperty('locked');
    expect(document.sections[copy]?.blockOrder).not.toContain('title');
  });

  it('leaves out what may not go there, and says why', () => {
    const at = { key: 'index', after: null, nextId: ids() };
    const wrong = insertSections(HOME, manifest, {
      ...at,
      items: [{ type: 'header' }, { type: 'gone' }, { type: 'rich-text' }],
    });
    expect(wrong).toMatchObject({ left: 2, problem: { code: 'not_allowed_here' } });
    expect(after(HOME, wrong.change).order).toHaveLength(5);
    const many = insertSections(HOME, manifest, {
      ...at,
      items: Array.from({ length: 6 }, () => ({ type: 'featured-collection' })),
    });
    expect(many).toMatchObject({ left: 2, problem: { code: 'too_many_of_type', maximum: 5 } });
    const full = insertSections(HOME, manifest, {
      ...at,
      items: Array.from({ length: 30 }, () => ({ type: 'rich-text' })),
    });
    expect(full).toMatchObject({ left: 9, problem: { code: 'too_many_sections', maximum: 25 } });
    expect(
      insertSections(HOME, manifest, { ...at, key: 'no-such', items: [{ type: 'hero' }] }).change,
    ).toBeNull();
  });

  it('drops blocks that a section accepts no more', () => {
    const { change } = insertSections(HOME, manifest, {
      key: 'index',
      items: [{ type: 'rich-text', blocks: { a: { type: 'button' } }, blockOrder: ['a', 'gone'] }],
      after: null,
      nextId: ids(),
    });
    const document = after(HOME, change);
    expect(document.sections[document.order.at(-1) ?? '']).toEqual({ type: 'rich-text' });
  });

  it('puts blocks in a section, within its limits', () => {
    const into = (sectionId: string, types: string[], from = HOME) =>
      insertBlocks(from, manifest, {
        sectionId,
        items: types.map((type) => ({ type })),
        after: 'title',
        nextId: ids(),
      });
    const pasted = into('hero', ['text', 'button', 'button']);
    expect(pasted).toMatchObject({ left: 1, problem: { code: 'too_many_of_type', maximum: 2 } });
    expect(after(HOME, pasted.change).sections.hero?.blockOrder).toEqual([
      'title',
      'new-1',
      'new-2',
      'shop',
    ]);
    expect(into('featured', ['text'])).toMatchObject({
      change: null,
      problem: { code: 'not_allowed_here' },
    });
    const bare = { ...HOME, sections: { ...HOME.sections, hero: { type: 'hero' } } };
    expect(after(bare, into('hero', ['text'], bare).change).sections.hero?.blockOrder).toEqual([
      'new-1',
    ]);
    const locked = after(HOME, setElementLocked(HOME, section('hero'), true));
    expect(into('hero', ['text'], locked).change).toBeNull();
    expect(
      into(
        'hero',
        Array.from({ length: 60 }, () => 'text'),
      ).problem?.code,
    ).toBe('too_many_blocks');
  });
});

describe('moving a block to another section', () => {
  const to = (sectionId: string, position: number, from = HOME, moved = block('hero', 'title')) =>
    moveBlockTo(from, manifest, moved, { sectionId, to: position }, ids());

  it('keeps what it is, under another identifier when its own is taken', () => {
    const document = after(HOME, to('second', 0));
    expect(document.sections.hero?.blockOrder).toEqual(['shop']);
    expect(document.sections.second?.blockOrder).toEqual(['new-1', 'title']);
    const shop = after(HOME, to('second', 9, HOME, block('hero', 'shop')));
    expect(shop.sections.second?.blockOrder).toEqual(['title', 'shop']);
    expect(shop.sections.second?.blocks?.shop).toEqual({ type: 'button', name: 'Shop' });
  });

  it('is refused where the block may not go', () => {
    expect(to('featured', 0)).toBeNull();
    expect(to('hero', 0)).toBeNull();
    expect(to('gone', 0)).toBeNull();
    expect(to('second', 0, HOME, section('hero'))).toBeNull();
    const locked = after(HOME, setElementLocked(HOME, section('second'), true));
    expect(to('second', 0, locked)).toBeNull();
    expect(sectionAccepts(HOME, manifest, 'gone', 'heading')).toBe(false);
  });
});

describe('several at once', () => {
  it('removes sections and blocks, but not what is locked', () => {
    const locked = after(HOME, setElementLocked(HOME, section('text'), true));
    const document = after(
      locked,
      removeElements(locked, [section('text'), section('featured'), block('hero', 'shop')]),
    );
    expect(document.order).toEqual(['hero', 'second', 'text']);
    expect(document.sections.hero?.blocks).toEqual({ title: { type: 'heading' } });
    expect(removeElements(locked, [section('text')])).toBeNull();
  });

  it('hides, shows, locks and unlocks', () => {
    const both = [section('hero'), section('text')];
    const hidden = after(HOME, setAll(HOME, both, 'disabled', true));
    expect(hidden.sections.hero?.disabled).toBe(true);
    expect(setAll(hidden, both, 'disabled', true)).toBeNull();
    const locked = after(hidden, setAll(hidden, both, 'locked', true));
    expect(setAll(locked, both, 'disabled', false)).toBeNull();
    expect(setAll(locked, [block('hero', 'shop')], 'locked', true)).toBeNull();
    expect(after(locked, setAll(locked, both, 'locked', false))).toEqual(hidden);
  });

  it('moves them together, closing up first when they are apart', () => {
    const step = (from: TemplateDocument, by: -1 | 1, ...names: string[]) =>
      stepElements(from, names.map(section), by);
    expect(after(HOME, step(HOME, -1, 'second', 'featured')).order).toEqual([
      'second',
      'featured',
      'hero',
      'text',
    ]);
    expect(after(HOME, step(HOME, 1, 'hero', 'featured')).order).toEqual([
      'hero',
      'featured',
      'second',
      'text',
    ]);
    expect(step(HOME, -1, 'hero', 'second')).toBeNull();
    expect(step(HOME, 1, 'featured', 'text')).toBeNull();
    expect(stepElements(HOME, [], 1)).toBeNull();
    const blocks = stepElements(HOME, [block('hero', 'shop')], -1);
    expect(after(HOME, blocks).sections.hero?.blockOrder).toEqual(['shop', 'title']);
    expect(stepElements(HOME, [block('hero', 'shop'), block('second', 'title')], -1)).toBeNull();
    expect(stepElements(HOME, [block('hero', 'shop'), section('text')], -1)).toBeNull();
  });
});

describe('an element’s own style (ADR-031)', () => {
  it('changes one value, making what holds it and leaving nothing empty', () => {
    const text = section('text');
    const large = after(HOME, changeStyle(HOME, text, ['mobile', 'fontSize'], '2rem'));
    expect(large.sections.text?.style).toEqual({ mobile: { fontSize: '2rem' } });
    const more = after(large, changeStyle(large, text, ['parts', 'body', 'base', 'gap'], '1px'));
    const less = after(more, changeStyle(more, text, ['mobile', 'fontSize'], undefined));
    expect(less.sections.text?.style).toEqual({ parts: { body: { base: { gap: '1px' } } } });
    const none = after(less, changeStyle(less, text, ['parts', 'body', 'base', 'gap'], undefined));
    expect(none).toEqual(HOME);
    expect(changeStyle(HOME, section('hero'), ['base', 'gap'], '4px')).toBeNull();
    expect(changeStyle(HOME, text, ['base', 'gap'], undefined)).toBeNull();
    expect(changeStyle(HOME, section('gone'), ['base', 'gap'], '4px')).toBeNull();
  });

  it('touches only the value it changes, so that others can be changed meanwhile', () => {
    expect(changeStyle(HOME, section('hero'), ['base', 'color'], '#000000')?.patch).toEqual([
      { op: 'add', path: '/sections/hero/style/base/color', value: '#000000' },
    ]);
  });

  it('replaces the style of several, or takes it away', () => {
    const style = { base: { opacity: 50 }, animation: { name: 'fade' }, css: 'color:red' };
    const both = [section('hero'), block('second', 'title')];
    const styled = after(HOME, replaceStyle(HOME, both, style));
    expect(styled.sections.hero?.style).toEqual(style);
    expect(styled.sections.second?.blocks?.title?.style).toEqual(style);
    expect(replaceStyle(styled, both, style)).toBeNull();
    expect(after(styled, replaceStyle(styled, both, undefined)).sections.hero).not.toHaveProperty(
      'style',
    );
  });
});

describe('a lock', () => {
  const locked = after(HOME, setElementLocked(HOME, section('hero'), true));
  const hero = section('hero');
  const title = block('hero', 'title');

  it('keeps a section and its blocks as they are', () => {
    expect(isLocked(locked, title)).toBe(true);
    expect(isLocked(locked, section('text'))).toBe(false);
    for (const element of [hero, title]) {
      expect(removeElement(locked, element)).toBeNull();
      expect(moveElement(locked, element, 1)).toBeNull();
      expect(setElementHidden(locked, element, true)).toBeNull();
      expect(renameElement(locked, element, 'Other')).toBeNull();
      expect(changeSetting(locked, element, 'text', 'Other')).toBeNull();
      expect(changeStyle(locked, element, ['base', 'gap'], '9px')).toBeNull();
      expect(replaceStyle(locked, [element], undefined)).toBeNull();
      expect(stepElements(locked, [element], 1)).toBeNull();
    }
    expect(setElementLocked(locked, title, true)).toBeNull();
    const add = { sectionId: 'hero', type: 'text', after: null, nextId: ids() };
    expect(addBlock(locked, manifest, add)).toBeNull();
    expect(duplicateElement(locked, manifest, title, ids())).toBeNull();
  });

  it('is opened again, and is not copied', () => {
    expect(after(locked, setElementLocked(locked, hero, false))).toEqual(HOME);
    const copied = after(locked, duplicateElement(locked, manifest, hero, ids()));
    expect(copied.sections[copied.order[1] ?? '']).not.toHaveProperty('locked');
    const one = after(HOME, setElementLocked(HOME, title, true));
    expect(removeElement(one, title)).toBeNull();
    expect(after(one, setElementLocked(one, title, false))).toEqual(HOME);
  });
});
