import { ManifestStructure, TemplateStructure } from '@sb/contracts';
import { applyPatch, createSeededRandom } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { theme } from '../../test/fixture-theme/theme.tsx';
import {
  addBlock,
  addSection,
  blockChoices,
  changeSetting,
  duplicateElement,
  duplicateRefusal,
  type ElementRef,
  moveElement,
  removeElement,
  renameElement,
  sectionChoices,
  setElementHidden,
  settingPatch,
  type StructureChange,
} from './structure.ts';
import { emptyTemplate, type TemplateDocument } from './template.ts';
import { validateTemplate } from './validate.ts';

const { manifest } = theme;

/** Identifiers in a sequence, as the editor's generator gives new ones. */
function ids(prefix = 'new'): () => string {
  let last = 0;
  return () => {
    last += 1;
    return `${prefix}-${String(last)}`;
  };
}

/** The document after a change, which the server must accept. */
function after(
  document: TemplateDocument,
  change: StructureChange | null,
  key = 'index',
): TemplateDocument {
  if (change === null) throw new Error('Refused');
  const applied = applyPatch(document, change.patch);
  if (!applied.ok) throw new Error(JSON.stringify(applied.error));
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
      blocks: { title: { type: 'heading' }, shop: { type: 'button', name: 'Shop' } },
      blockOrder: ['title', 'shop'],
    },
    featured: { type: 'featured-collection' },
    text: { type: 'rich-text' },
  },
  order: ['hero', 'featured', 'text'],
};
const section = (sectionId: string): ElementRef => ({ sectionId, blockId: null });
const block = (sectionId: string, blockId: string): ElementRef => ({ sectionId, blockId });

describe('what can be added (P5.2.4)', () => {
  it('offers the sections that may go in a template or a group', () => {
    const typesIn = (key: string) =>
      sectionChoices(emptyTemplate(), manifest, key).map(({ type }) => type);
    expect(typesIn('group.header')).toEqual(['header']);
    expect(typesIn('index')).toContain('hero');
    expect(typesIn('index')).not.toContain('product-main');
    expect(typesIn('product.gift')).toContain('product-main');
    expect(typesIn('no-such')).toEqual([]);
  });

  it('says why a section or block cannot be added now', () => {
    const header = after(
      emptyTemplate(),
      addSection(emptyTemplate(), manifest, {
        key: 'group.header',
        type: 'header',
        after: null,
        nextId: ids(),
      }),
      'group.header',
    );
    const refusal = { code: 'too_many_of_type', maximum: 1 };
    expect(sectionChoices(header, manifest, 'group.header')).toEqual([
      { type: 'header', presets: [], refusal },
    ]);
    expect(duplicateRefusal(header, manifest, section('new-1'))).toEqual(refusal);
    expect(duplicateElement(header, manifest, section('new-1'), ids('copy'))).toBeNull();

    const full = {
      ...emptyTemplate(),
      sections: Object.fromEntries(
        Array.from({ length: 25 }, (_, index) => [`s${String(index)}`, { type: 'hero' }]),
      ),
    };
    expect(sectionChoices(full, manifest, 'index')[0]?.refusal).toEqual({
      code: 'too_many_sections',
      maximum: 25,
    });
  });

  it('counts blocks by type and by section', () => {
    const twoButtons = after(HOME, duplicateElement(HOME, manifest, block('hero', 'shop'), ids()));
    expect(blockChoices(twoButtons, manifest, 'hero')).toEqual([
      { type: 'heading', refusal: null },
      { type: 'button', refusal: { code: 'too_many_of_type', maximum: 2 } },
      { type: 'text', refusal: null },
    ]);
    const add = (document: TemplateDocument, type: string) =>
      addBlock(document, manifest, { sectionId: 'hero', type, after: null, nextId: ids('b') });
    expect(add(twoButtons, 'button')).toBeNull();
    const four = after(twoButtons, add(twoButtons, 'text'));
    expect(blockChoices(four, manifest, 'hero')[0]?.refusal).toEqual({
      code: 'too_many_blocks',
      maximum: 4,
    });
    expect(blockChoices(HOME, manifest, 'gone')).toEqual([]);
  });
});

describe('changes to the structure (P5.2.3)', () => {
  it('adds a section as its preset describes, where asked', () => {
    const change = addSection(HOME, manifest, {
      key: 'index',
      type: 'hero',
      after: 'hero',
      nextId: ids(),
    });
    const home = after(HOME, change);
    expect(home.order).toEqual(['hero', 'new-3', 'featured', 'text']);
    expect(home.sections['new-3']).toEqual({
      type: 'hero',
      settings: { height: 70 },
      blocks: {
        'new-1': { type: 'heading', settings: { text: 'Welcome' } },
        'new-2': { type: 'button' },
      },
      blockOrder: ['new-1', 'new-2'],
    });
    expect(change?.element).toEqual(section('new-3'));
  });

  it('adds a section without a preset with its defaults, last', () => {
    const add = { key: 'index', type: 'rich-text', after: null, nextId: ids() };
    const home = after(HOME, addSection(HOME, manifest, add));
    expect(home.sections['new-1']).toEqual({ type: 'rich-text' });
    expect(home.order.at(-1)).toBe('new-1');
    expect(addSection(HOME, manifest, { ...add, type: 'product-main' })).toBeNull();
  });

  it('adds the first block of a section, and others after a block', () => {
    const nextId = ids();
    const first = { sectionId: 'text', type: 'heading', after: null, nextId };
    let home = after(HOME, addBlock(HOME, manifest, first));
    home = after(home, addBlock(home, manifest, { ...first, type: 'text' }));
    home = after(home, addBlock(home, manifest, { ...first, after: 'new-1' }));
    expect(home.sections.text?.blockOrder).toEqual(['new-1', 'new-3', 'new-2']);
  });

  it('duplicates with new identifiers, after the original', () => {
    const home = after(HOME, duplicateElement(HOME, manifest, section('hero'), ids()));
    expect(home.order).toEqual(['hero', 'new-3', 'featured', 'text']);
    expect(home.sections['new-3']).toEqual({
      type: 'hero',
      settings: { height: 85 },
      blocks: { 'new-1': { type: 'heading' }, 'new-2': { type: 'button', name: 'Shop' } },
      blockOrder: ['new-1', 'new-2'],
    });
    expect(duplicateElement(HOME, manifest, section('gone'), ids())).toBeNull();
  });

  it('removes a section or a block, from the order too', () => {
    const without = after(HOME, removeElement(HOME, section('featured')));
    expect(without.order).toEqual(['hero', 'text']);
    const blockless = after(HOME, removeElement(HOME, block('hero', 'title')));
    expect(blockless.sections.hero?.blockOrder).toEqual(['shop']);
    expect(removeElement(HOME, block('hero', 'gone'))).toBeNull();
  });

  it('moves among siblings, and nowhere else', () => {
    expect(after(HOME, moveElement(HOME, section('hero'), 2)).order).toEqual([
      'featured',
      'text',
      'hero',
    ]);
    const swapped = after(HOME, moveElement(HOME, block('hero', 'shop'), 0));
    expect(swapped.sections.hero?.blockOrder).toEqual(['shop', 'title']);
    for (const to of [0, -1, 3]) expect(moveElement(HOME, section('hero'), to)).toBeNull();
    expect(moveElement(HOME, section('gone'), 1)).toBeNull();
  });

  it('hides and shows, and names and gives the theme’s name back', () => {
    const hidden = after(HOME, setElementHidden(HOME, section('hero'), true));
    expect(hidden.sections.hero?.disabled).toBe(true);
    expect(setElementHidden(hidden, section('hero'), true)).toBeNull();
    expect(after(hidden, setElementHidden(hidden, section('hero'), false))).toEqual(HOME);

    const named = after(HOME, renameElement(HOME, block('hero', 'title'), '  Big title '));
    expect(named.sections.hero?.blocks?.title?.name).toBe('Big title');
    expect(after(named, renameElement(named, block('hero', 'title'), ' '))).toEqual(HOME);
    expect(renameElement(HOME, section('hero'), '')).toBeNull();
  });
});

describe('changes to settings (P5.3.1)', () => {
  it('stores a value, and nothing once it is the default again', () => {
    const text = after(HOME, changeSetting(HOME, block('hero', 'title'), 'text', 'Hello'));
    expect(text.sections.hero?.blocks?.title?.settings).toEqual({ text: 'Hello' });

    const taller = after(text, changeSetting(text, section('hero'), 'height', 90));
    expect(taller.sections.hero?.settings).toEqual({ height: 90 });
    const usual = after(taller, changeSetting(taller, section('hero'), 'height', undefined));
    expect(usual.sections.hero?.settings).toEqual({});
  });

  it('changes nothing that is so already, nor an element that is gone', () => {
    expect(changeSetting(HOME, section('hero'), 'height', 85)).toBeNull();
    expect(changeSetting(HOME, section('text'), 'heading', undefined)).toBeNull();
    expect(changeSetting(HOME, section('gone'), 'heading', 'x')).toBeNull();
    // An inherited member is no stored setting.
    expect(settingPatch({}, '', 'constructor', undefined)).toBeNull();
  });

  it('names a setting of the theme itself by its key', () => {
    expect(settingPatch({}, '', 'colorAccent', '#ff0000')).toEqual([
      { op: 'add', path: '/colorAccent', value: '#ff0000' },
    ]);
    expect(settingPatch({ logo: { mediaId: 'a' } }, '', 'logo', { mediaId: 'a' })).toBeNull();
  });
});

describe('the editor and the server agree', () => {
  it('reads what this SDK writes as the contracts describe it', () => {
    expect(ManifestStructure.parse(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest);
    expect(TemplateStructure.parse(HOME)).toEqual(HOME);
  });

  it('makes only documents the validator accepts, and refuses what it rejects', () => {
    const fill = createSeededRandom('structure');
    /** From 0 to just under 1. */
    const random = () => {
      const bytes = new Uint8Array(4);
      fill(bytes);
      return new DataView(bytes.buffer).getUint32(0) / 2 ** 32;
    };
    const pick = <T>(items: readonly T[]): T | undefined =>
      items[Math.floor(random() * items.length)];
    for (const key of ['index', 'product', 'group.footer']) {
      const nextId = ids(key.replace('.', '-'));
      let document = emptyTemplate();
      for (let step = 0; step < 400; step += 1) {
        const sectionId = pick(document.order) ?? 'none';
        const blockId = pick(document.sections[sectionId]?.blockOrder ?? []) ?? null;
        const element = random() < 0.5 ? section(sectionId) : { sectionId, blockId };
        const choice = pick(sectionChoices(document, manifest, key));
        const added = pick(blockChoices(document, manifest, sectionId));
        const changes = [
          () =>
            choice === undefined
              ? null
              : addSection(document, manifest, {
                  key,
                  type: choice.type,
                  after: random() < 0.5 ? sectionId : null,
                  nextId,
                }),
          () =>
            added === undefined
              ? null
              : addBlock(document, manifest, {
                  sectionId,
                  type: added.type,
                  after: blockId,
                  nextId,
                }),
          () => duplicateElement(document, manifest, element, nextId),
          () => moveElement(document, element, Math.floor(random() * 6)),
          () => setElementHidden(document, element, random() < 0.5),
          () => (random() < 0.3 ? removeElement(document, element) : null),
        ];
        // What is refused, forced, is what the validator rejects, for the same reason.
        if (choice !== undefined && choice.refusal !== null) {
          const forced = { ...document.sections, forced: { type: choice.type } };
          const rejected = validateTemplate(
            { ...document, sections: forced, order: [...document.order, 'forced'] },
            manifest,
            { key },
          );
          expect(rejected.ok ? [] : rejected.error.map(({ code }) => code)).toContain(
            choice.refusal.code,
          );
        }
        const change = pick(changes)?.() ?? null;
        if (change !== null) document = after(document, change, key);
      }
      expect(Object.keys(document.sections).length).toBeGreaterThan(0);
    }
    // 1,200 steps, each validated: beside other packages' tests, a CI machine takes over 5 seconds.
  }, 30_000);
});
