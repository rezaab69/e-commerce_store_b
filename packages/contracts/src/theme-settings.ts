// Setting descriptors as a theme's manifest declares them (storefront §2, §5): what an editor
// needs to show a field for every setting (P3.6.3). The theme SDK writes them; a test there keeps
// every builder readable here. Labels are paths into the theme's text, or text.
import { z } from 'zod';

export const SETTING_KINDS = [
  'text',
  'textarea',
  'richtext',
  'html',
  'css',
  'number',
  'range',
  'checkbox',
  'select',
  'segmented',
  'color',
  'color_scheme',
  'font',
  'alignment',
  'spacing',
  'date_time',
  'image',
  'video_url',
  'link',
  'app_block',
  'product',
  'collection',
  'page',
  'blog',
  'menu',
  'product_list',
  'collection_list',
] as const;

export type SettingKind = (typeof SETTING_KINDS)[number];

export const SETTING_ALIGNMENTS = ['start', 'center', 'end'] as const;
export const SETTING_SPACINGS = ['none', 'xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const;
/** The hosts a `video_url` may name, over HTTPS. */
export const SETTING_VIDEO_HOSTS = [
  'www.youtube.com',
  'youtube.com',
  'youtu.be',
  'vimeo.com',
  'player.vimeo.com',
] as const;

const base = {
  label: z.string(),
  info: z.string().optional(),
  group: z.string().optional(),
  visibleIf: z
    .object({ setting: z.string(), equals: z.union([z.string(), z.number(), z.boolean()]) })
    .optional(),
};

export const SettingDescriptor = z.discriminatedUnion('kind', [
  z.object({
    ...base,
    kind: z.enum(['text', 'textarea', 'richtext', 'html', 'css']),
    maxLength: z.int().positive(),
    default: z.string().optional(),
  }),
  z.object({
    ...base,
    kind: z.literal('number'),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().positive().optional(),
    default: z.number().optional(),
  }),
  z.object({
    ...base,
    kind: z.literal('range'),
    min: z.number(),
    max: z.number(),
    step: z.number().positive(),
    unit: z.string().optional(),
    default: z.number(),
  }),
  z.object({ ...base, kind: z.literal('checkbox'), default: z.boolean() }),
  z.object({
    ...base,
    kind: z.enum(['select', 'segmented']),
    options: z.array(z.object({ value: z.string(), label: z.string() })).min(1),
    default: z.string(),
  }),
  z.object({
    ...base,
    kind: z.literal('color'),
    /** The color settings beside it that it is read on: an editor warns of too little contrast. */
    contrastWith: z.array(z.string()).min(1).optional(),
    default: z.string().optional(),
  }),
  z.object({
    ...base,
    kind: z.enum(['color_scheme', 'font']),
    default: z.string().optional(),
  }),
  z.object({ ...base, kind: z.literal('alignment'), default: z.enum(SETTING_ALIGNMENTS) }),
  z.object({ ...base, kind: z.literal('spacing'), default: z.enum(SETTING_SPACINGS) }),
  z.object({
    ...base,
    kind: z.enum([
      'date_time',
      'image',
      'video_url',
      'link',
      'app_block',
      'product',
      'collection',
      'page',
      'blog',
      'menu',
    ]),
  }),
  z.object({
    ...base,
    kind: z.enum(['product_list', 'collection_list']),
    max: z.int().positive(),
  }),
]);

export type SettingDescriptor = z.output<typeof SettingDescriptor>;

export const SettingsSchemaOf = z.record(z.string(), SettingDescriptor);

export type SettingsSchemaOf = z.output<typeof SettingsSchemaOf>;

/** The parts of a theme's manifest (`getThemeManifest`) that its global settings form needs. */
export const ManifestSettings = z.looseObject({
  name: z.string(),
  settings: SettingsSchemaOf,
  stylePresets: z.array(
    z.object({ name: z.string(), settings: z.record(z.string(), z.unknown()) }),
  ),
  colorSchemes: z.array(z.string()).nullable(),
});

export type ManifestSettings = z.output<typeof ManifestSettings>;

/** The parts of a theme's manifest that the visual editor needs (P5.1.1, P5.3.1). */
const PresetSettings = z.record(z.string(), z.unknown());

export const ManifestStructure = z.looseObject({
  sections: z.record(
    z.string(),
    z.looseObject({
      name: z.string(),
      /** Where the editor offers it; one it does not know counts as none. */
      category: z.string().optional(),
      settings: SettingsSchemaOf,
      /** The block types it accepts. */
      blocks: z.array(z.string()),
      maxBlocks: z.int().positive().nullable(),
      maxPerTemplate: z.int().positive().nullable(),
      /** The template types and groups it may go in; `null` for every template and no group. */
      templates: z.array(z.string()).nullable(),
      presets: z.array(
        z.looseObject({
          name: z.string(),
          settings: PresetSettings,
          blocks: z.array(z.looseObject({ type: z.string(), settings: PresetSettings })),
        }),
      ),
    }),
  ),
  blocks: z.record(
    z.string(),
    z.looseObject({
      name: z.string(),
      settings: SettingsSchemaOf,
      limit: z.int().positive().nullable(),
    }),
  ),
});

export type ManifestStructure = z.output<typeof ManifestStructure>;

const instance = {
  type: z.string(),
  /** What the merchant calls it, instead of the theme's name for its type. */
  name: z.string().optional(),
  disabled: z.boolean().optional(),
  locked: z.boolean().optional(),
  /** What differs from the theme's defaults. */
  settings: z.record(z.string(), z.unknown()).optional(),
  /** Its own look (ADR-031), as the theme SDK describes it. */
  style: z.record(z.string(), z.unknown()).optional(),
};

/** A template document (storefront §5), as the visual editor reads it. */
export const TemplateStructure = z.looseObject({
  sections: z.record(
    z.string(),
    z.looseObject({
      ...instance,
      blocks: z.record(z.string(), z.looseObject(instance)).optional(),
      blockOrder: z.array(z.string()).optional(),
    }),
  ),
  order: z.array(z.string()),
});

export type TemplateStructure = z.output<typeof TemplateStructure>;

/** The settings by group, groups in the order their first setting comes; ungrouped as `null`. */
export function settingGroups(
  settings: SettingsSchemaOf,
): { readonly group: string | null; readonly keys: readonly string[] }[] {
  const groups = new Map<string | null, string[]>();
  for (const [key, descriptor] of Object.entries(settings)) {
    const group = descriptor.group ?? null;
    groups.set(group, [...(groups.get(group) ?? []), key]);
  }
  return [...groups].map(([group, keys]) => ({ group, keys }));
}
