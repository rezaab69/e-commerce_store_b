import { describe, expect, it } from 'vitest';

import { buildManifest, resolveTemplate, usesSources, validateTemplate } from './document/index.ts';
import { defineBlock, defineSection } from './define.ts';
import { s } from './settings.ts';
import { type SourceData, sourceKeyOf, valueOfSource } from './sources.ts';
import type { StorefrontImage } from './data/types.ts';

const image: StorefrontImage = {
  id: 'med_01h455vb4pex5vsknk084sn02q',
  url: 'https://images.example/a.jpg',
  width: 800,
  height: 600,
  alt: 'A label',
  focalPoint: null,
  sizes: [],
  placeholder: null,
};
const data = (
  type: SourceData['type'],
  value: SourceData['value'],
  text = String(value),
): SourceData => ({ type, value, text, image: type === 'image' ? image : null });

const note = defineBlock({
  type: 'note',
  name: 'Note',
  settings: { text: s.richtext({ label: 'Text' }) },
});
const facts = defineSection({
  type: 'facts',
  name: 'Facts',
  templates: ['product', 'collection', 'index', 'group.footer'],
  blocks: [note],
  settings: {
    heading: s.text({ label: 'Heading', maxLength: 10, default: 'About it' }),
    width: s.range({ label: 'Width', min: 1, max: 4, step: 1, default: 2 }),
    wide: s.checkbox({ label: 'Wide' }),
    accent: s.color({ label: 'Accent' }),
    picture: s.image({ label: 'Picture' }),
    guide: s.link({ label: 'Guide' }),
    film: s.videoUrl({ label: 'Film' }),
    style: s.select({ label: 'Style', options: [{ value: 'a', label: 'A' }], default: 'a' }),
  },
  Component: () => null,
});
const built = buildManifest({
  name: 'test',
  version: '1.0.0',
  settings: { title: s.text({ label: 'Title' }) },
  sections: [facts],
});
if (!built.ok) throw new Error(built.error.join('\n'));
const manifest = built.value;

const documentOf = (settings: Record<string, unknown>, text?: unknown) => ({
  schemaVersion: 1 as const,
  sections: {
    facts: {
      type: 'facts',
      settings,
      ...(text === undefined
        ? {}
        : { blocks: { note: { type: 'note', settings: { text } } }, blockOrder: ['note'] }),
    },
  },
  order: ['facts'],
});
const show = (settings: Record<string, unknown>, sources: Record<string, SourceData>) =>
  resolveTemplate(documentOf(settings), manifest, {
    images: new Map(),
    links: new Map(),
    sources: new Map(Object.entries(sources)),
  }).sections[0]?.settings;

describe('a setting that shows custom data (CAT-010, storefront §5 rule 6)', () => {
  it('is stored as the key of a field, where the page has a product or a collection', () => {
    const document = documentOf(
      { heading: { metafield: 'care' }, picture: { metafield: 'label' } },
      { metafield: 'story' },
    );
    expect(validateTemplate(document, manifest, { key: 'product' }).ok).toBe(true);
    expect(validateTemplate(document, manifest, { key: 'collection.sale' }).ok).toBe(true);
    expect(validateTemplate(document, manifest, { key: 'index' })).toMatchObject({
      error: [
        { path: '/sections/facts/settings/heading', code: 'source_not_allowed' },
        { path: '/sections/facts/settings/picture', code: 'source_not_allowed' },
        { path: '/sections/facts/blocks/note/settings/text', code: 'source_not_allowed' },
      ],
    });
    expect(usesSources(document)).toBe(true);
    expect(usesSources(documentOf({ heading: 'Care' }))).toBe(false);
  });

  it('names one field by its key, in a setting that can show one', () => {
    const issues = (settings: Record<string, unknown>) =>
      validateTemplate(documentOf(settings), manifest, { key: 'product' });
    expect(issues({ style: { metafield: 'care' } })).toMatchObject({
      error: [{ path: '/sections/facts/settings/style', code: 'source_not_allowed' }],
    });
    for (const wrong of [
      { metafield: 'Care' },
      { metafield: 3 },
      { metafield: 'care', mediaId: 'x' },
    ]) {
      expect(issues({ heading: wrong })).toMatchObject({
        error: [{ path: '/sections/facts/settings/heading/metafield', code: 'invalid_format' }],
      });
    }
    expect(sourceKeyOf('care')).toBeNull();
  });

  it('shows what the resource holds, in the form of the setting', () => {
    expect(
      show(
        {
          heading: { metafield: 'made' },
          width: { metafield: 'columns' },
          wide: { metafield: 'gift' },
          accent: { metafield: 'shade' },
          picture: { metafield: 'label' },
          guide: { metafield: 'guide' },
          film: { metafield: 'film' },
        },
        {
          made: data('date', '2026-12-24', 'December 24, 2026'),
          columns: data('number', 3),
          gift: data('boolean', true),
          shade: data('color', '#aa3300'),
          label: data('image', image.id),
          guide: data('url', 'https://lamps.example/guide.pdf'),
          film: data('url', 'https://vimeo.com/1'),
        },
      ),
    ).toMatchObject({
      // Longer than a merchant may type into the setting, and whole.
      heading: 'December 24, 2026',
      width: 3,
      wide: true,
      accent: '#aa3300',
      picture: image,
      guide: { href: 'https://lamps.example/guide.pdf' },
      film: 'https://vimeo.com/1',
    });
  });

  it('shows the default where the resource holds nothing, or what the setting cannot show', () => {
    const settings = {
      heading: { metafield: 'care' },
      width: { metafield: 'columns' },
      accent: { metafield: 'columns' },
      picture: { metafield: 'label' },
      film: { metafield: 'film' },
    };
    const defaults = { heading: 'About it', width: 2, accent: null, picture: null, film: null };
    expect(show(settings, {})).toMatchObject(defaults);
    expect(
      show(settings, { columns: data('number', 40), film: data('url', 'https://films.example/1') }),
    ).toMatchObject(defaults);
    // A page without a product or a collection, such as the footer's.
    expect(resolveTemplate(documentOf(settings), manifest).sections[0]?.settings).toMatchObject(
      defaults,
    );
  });

  it('shows plain text as rich text without letting it become markup', () => {
    expect(
      valueOfSource('richtext', data('multiline_text', 'One <b>\ntwo\n\n\nThree & "four"')),
    ).toBe('<p>One &lt;b&gt;<br>two</p><p>Three &amp; &quot;four&quot;</p>');
    expect(valueOfSource('richtext', data('rich_text', '<p>Safe</p>'))).toBe('<p>Safe</p>');
    expect(valueOfSource('product', data('text', 'x'))).toBeUndefined();
  });
});
