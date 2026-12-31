// Type-level tests (P3-WP1 Verify): what a theme author's declarations infer to. The compiler checks
// them; `@ts-expect-error` marks declarations that must not compile.
import { describe, expectTypeOf, test } from 'vitest';

import type { RichTextHtml, StorefrontImage, StorefrontProductSummary } from './data/types.ts';
import { defineBlock, defineSection, defineTheme } from './define.ts';
import type { BlockAttributes, NoSettings } from './definitions.ts';
import {
  type Alignment,
  type ImageValue,
  type LinkValue,
  type ResolvedLink,
  type ResolvedSetting,
  type ResolvedSettings,
  s,
  type SettingsSchema,
  type Spacing,
  type StoredSettings,
} from './settings.ts';

/** The value a component receives for a setting: a type-level probe, never called. */
declare function resolvedOf<S>(setting: S): ResolvedSetting<S>;
/** The overrides a document may store for a settings schema: a type-level probe, never called. */
declare function storedOf<S extends SettingsSchema>(schema: S): StoredSettings<S>;

describe('setting values', () => {
  test('text-like settings are strings, or null without a default', () => {
    expectTypeOf(
      resolvedOf(s.text({ label: 'Heading', default: 'Hello' })),
    ).toEqualTypeOf<string>();
    expectTypeOf(resolvedOf(s.text({ label: 'Heading' }))).toEqualTypeOf<string | null>();
    expectTypeOf<
      ResolvedSetting<ReturnType<typeof s.richtext>>
    >().toEqualTypeOf<RichTextHtml | null>();
    expectTypeOf(
      resolvedOf(s.richtext({ label: 'Body', default: '<p>Hi</p>' })),
    ).toEqualTypeOf<RichTextHtml>();
  });

  test('numbers, ranges and checkboxes', () => {
    expectTypeOf(resolvedOf(s.number({ label: 'Count' }))).toEqualTypeOf<number | null>();
    expectTypeOf(resolvedOf(s.number({ label: 'Count', default: 3 }))).toEqualTypeOf<number>();
    expectTypeOf(
      resolvedOf(s.range({ label: 'Height', min: 1, max: 10, default: 5 })),
    ).toEqualTypeOf<number>();
    expectTypeOf(resolvedOf(s.checkbox({ label: 'Show' }))).toEqualTypeOf<boolean>();
  });

  test('choices are the union of their option values', () => {
    expectTypeOf(
      resolvedOf(s.select({ label: 'Columns', options: ['2', '3', '4'] })),
    ).toEqualTypeOf<'2' | '3' | '4'>();
    expectTypeOf(
      resolvedOf(
        s.segmented({
          label: 'Style',
          options: [
            { value: 'solid', label: 'Solid' },
            { value: 'outline', label: 'Outline' },
          ],
          default: 'outline',
        }),
      ),
    ).toEqualTypeOf<'solid' | 'outline'>();
    // @ts-expect-error -- a default must be one of the options
    s.select({ label: 'Columns', options: ['2', '3'], default: '5' });
  });

  test('tokens, media, links and references', () => {
    expectTypeOf<ResolvedSetting<ReturnType<typeof s.alignment>>>().toEqualTypeOf<Alignment>();
    expectTypeOf<ResolvedSetting<ReturnType<typeof s.spacing>>>().toEqualTypeOf<Spacing>();
    expectTypeOf(
      resolvedOf(s.color({ label: 'Accent', default: '#000000' })),
    ).toEqualTypeOf<string>();
    expectTypeOf<
      ResolvedSetting<ReturnType<typeof s.image>>
    >().toEqualTypeOf<StorefrontImage | null>();
    expectTypeOf<ResolvedSetting<ReturnType<typeof s.link>>>().toEqualTypeOf<ResolvedLink | null>();
    expectTypeOf<ResolvedSetting<ReturnType<typeof s.collection>>>().toEqualTypeOf<string | null>();
    expectTypeOf<ResolvedSetting<ReturnType<typeof s.productList>>>().toEqualTypeOf<
      readonly string[]
    >();
  });

  test('stored settings are the overrides a document may hold', () => {
    const stored = storedOf({
      heading: s.text({ label: 'Heading' }),
      columns: s.select({ label: 'Columns', options: ['2', '3'] }),
      image: s.image({ label: 'Image' }),
      link: s.link({ label: 'Link' }),
      products: s.productList({ label: 'Products' }),
    });
    expectTypeOf(stored).toEqualTypeOf<{
      readonly heading?: string;
      readonly columns?: '2' | '3';
      readonly image?: ImageValue;
      readonly link?: LinkValue;
      readonly products?: readonly string[];
    }>();
  });
});

const heading = defineBlock({
  type: 'heading',
  name: 'Heading',
  settings: { text: s.text({ label: 'Text', default: 'Title' }) },
});
const button = defineBlock({
  type: 'button',
  name: 'Button',
  settings: { link: s.link({ label: 'Link' }), wide: s.checkbox({ label: 'Wide' }) },
});

describe('sections', () => {
  test('a component receives its settings, blocks and loader data typed', () => {
    defineSection({
      type: 'featured',
      name: 'Featured',
      blocks: [heading, button],
      settings: {
        collection: s.collection({ label: 'Collection' }),
        count: s.range({ label: 'Count', min: 1, max: 8, default: 4 }),
      },
      async loader({ settings, blocks, storefront }) {
        for (const block of blocks) {
          expectTypeOf(block.type).toEqualTypeOf<'heading' | 'button'>();
          if (block.type === 'heading') expectTypeOf(block.settings.text).toEqualTypeOf<string>();
          expectTypeOf(block).not.toHaveProperty('attributes');
        }
        expectTypeOf(settings).toEqualTypeOf<
          ResolvedSettings<{
            collection: ReturnType<typeof s.collection>;
            count: ReturnType<typeof s.range>;
          }>
        >();
        expectTypeOf(settings.collection).toEqualTypeOf<string | null>();
        if (settings.collection === null) return { products: [] };
        return { products: await storefront.collections.products(settings.collection) };
      },
      Component: ({ settings, blocks, data }) => {
        expectTypeOf(settings.count).toEqualTypeOf<number>();
        expectTypeOf(data).toEqualTypeOf<{
          products: readonly StorefrontProductSummary[];
        } | null>();
        for (const block of blocks) {
          expectTypeOf(block.attributes).toEqualTypeOf<BlockAttributes>();
          if (block.type === 'heading') expectTypeOf(block.settings.text).toEqualTypeOf<string>();
          else {
            expectTypeOf(block.type).toEqualTypeOf<'button'>();
            expectTypeOf(block.settings.link).toEqualTypeOf<ResolvedLink | null>();
            expectTypeOf(block.settings.wide).toEqualTypeOf<boolean>();
          }
        }
        return null;
      },
    });
  });

  test('a section without a loader has null data, and without blocks none', () => {
    defineSection({
      type: 'divider',
      name: 'Divider',
      Component: ({ data, blocks, settings }) => {
        expectTypeOf(data).toEqualTypeOf<null>();
        expectTypeOf(blocks).toEqualTypeOf<readonly never[]>();
        // eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type -- the point: no settings
        expectTypeOf(settings).toEqualTypeOf<ResolvedSettings<NoSettings>>();
        expectTypeOf(settings).not.toHaveProperty('heading');
        return null;
      },
    });
  });

  test('presets are checked against the schema and the accepted blocks', () => {
    defineSection({
      type: 'banner',
      name: 'Banner',
      blocks: [heading],
      settings: { height: s.range({ label: 'Height', min: 1, max: 9, default: 3 }) },
      presets: [
        {
          name: 'Tall',
          settings: { height: 9 },
          blocks: [{ type: 'heading', settings: { text: 'Hi' } }],
        },
      ],
      Component: () => null,
    });
    defineSection({
      type: 'banner',
      name: 'Banner',
      blocks: [heading],
      settings: { height: s.range({ label: 'Height', min: 1, max: 9, default: 3 }) },
      // @ts-expect-error -- a preset stores values of the setting's type
      presets: [{ name: 'Tall', settings: { height: 'tall' } }],
      Component: () => null,
    });
    defineSection({
      type: 'banner',
      name: 'Banner',
      blocks: [heading],
      // @ts-expect-error -- a preset may only add the blocks the section accepts
      presets: [{ name: 'Tall', blocks: [{ type: 'button' }] }],
      Component: () => null,
    });
  });

  test('a component reads only the settings its schema declares', () => {
    defineSection({
      type: 'note',
      name: 'Note',
      settings: { text: s.text({ label: 'Text' }) },
      Component: ({ settings }) => {
        expectTypeOf(settings).toHaveProperty('text');
        expectTypeOf(settings).not.toHaveProperty('missing');
        return null;
      },
    });
  });
});

describe('themes', () => {
  test('style presets are typed by the global settings', () => {
    const section = defineSection({ type: 'divider', name: 'Divider', Component: () => null });
    const settings = { accent: s.color({ label: 'Accent', default: '#000000' }) };
    expectTypeOf(
      defineTheme({ name: 'typed', version: '1.0.0', settings, sections: [section] }).settings,
    ).toEqualTypeOf<typeof settings>();
    defineTheme({
      name: 'typed',
      version: '1.0.0',
      settings,
      sections: [section],
      // @ts-expect-error -- a style preset stores values of the setting's type
      stylePresets: [{ name: 'Dark', settings: { accent: 3 } }],
    });
  });
});
