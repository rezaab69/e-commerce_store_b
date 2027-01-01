// The theme manifest (storefront §2): a theme's schemas as data — global settings, style presets,
// sections, blocks, presets and limits — extracted from its definitions at build time. The API
// validates documents against it without loading theme code (P3-WP2).
import { err, ok, type Result } from '@sb/core';

import type { AnySectionDefinition, BlockDefinition, ThemeInput } from '../definitions.ts';
import type { SettingDescriptor, SettingsSchema } from '../settings.ts';
import { checkValue, type ValueContext } from '../values.ts';
import type { StyleContext } from './element-style.ts';
import { DEFAULT_TEMPLATE_LIMITS } from './limits.ts';
import { SECTION_GROUPS, type SectionCategory, TEMPLATE_TYPES } from './template.ts';

/** The version of the manifest format. */
export const MANIFEST_VERSION = 1;

export type SettingsManifest = Readonly<Record<string, SettingDescriptor>>;

export interface PresetManifest {
  readonly name: string;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly blocks: readonly {
    readonly type: string;
    readonly settings: Readonly<Record<string, unknown>>;
  }[];
}

export interface SectionManifest {
  readonly name: string;
  /** Where the editor offers it; missing for a section it offers after the others. */
  readonly category?: SectionCategory;
  readonly settings: SettingsManifest;
  /** The block types the section accepts. */
  readonly blocks: readonly string[];
  readonly maxBlocks: number | null;
  readonly maxPerTemplate: number | null;
  /** Template types and section groups it may be added to; `null`: every template, no group. */
  readonly templates: readonly string[] | null;
  readonly presets: readonly PresetManifest[];
  readonly loader: boolean;
}

export interface BlockManifest {
  readonly name: string;
  readonly settings: SettingsManifest;
  readonly limit: number | null;
}

export interface ThemeManifest {
  readonly manifestVersion: typeof MANIFEST_VERSION;
  readonly name: string;
  readonly version: string;
  readonly major: number;
  readonly settings: SettingsManifest;
  readonly stylePresets: readonly {
    readonly name: string;
    readonly settings: Readonly<Record<string, unknown>>;
  }[];
  readonly colorSchemes: readonly string[] | null;
  readonly sections: Readonly<Record<string, SectionManifest>>;
  readonly blocks: Readonly<Record<string, BlockManifest>>;
  /** The major versions the theme can migrate to. */
  readonly migrations: readonly number[];
}

const TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SETTING_KEY = /^[a-z][A-Za-z0-9]*$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const PLACES: readonly string[] = [...TEMPLATE_TYPES, ...SECTION_GROUPS];

function isPositiveInteger(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Collects problems; each names where it is. */
class Problems {
  readonly list: string[] = [];
  add(where: string, problem: string): void {
    this.list.push(`${where}: ${problem}`);
  }
}

function checkDescriptor(
  where: string,
  key: string,
  descriptor: SettingDescriptor,
  siblings: SettingsSchema,
  context: ValueContext,
  problems: Problems,
): void {
  const at = `${where}.${key}`;
  if (!SETTING_KEY.test(key)) problems.add(at, 'a setting key is a camelCase word');
  const { kind } = descriptor;
  if ('maxLength' in descriptor) {
    if (!isPositiveInteger(descriptor.maxLength)) {
      problems.add(at, 'the maximum length is a positive whole number');
    }
  } else if (kind === 'range') {
    if (!(descriptor.min < descriptor.max)) problems.add(at, 'the minimum is below the maximum');
    if (!(descriptor.step > 0)) problems.add(at, 'the step is positive');
  } else if (kind === 'number') {
    const { min, max, step } = descriptor;
    if (min !== undefined && max !== undefined && min > max) {
      problems.add(at, 'the minimum is not above the maximum');
    }
    if (step !== undefined && !(step > 0)) problems.add(at, 'the step is positive');
  } else if (kind === 'select' || kind === 'segmented') {
    const values = descriptor.options.map(({ value }) => value);
    if (values.length === 0) problems.add(at, 'a choice has at least one option');
    if (new Set(values).size !== values.length) problems.add(at, 'option values are unique');
  } else if (kind === 'product_list' || kind === 'collection_list') {
    if (!isPositiveInteger(descriptor.max)) {
      problems.add(at, 'the maximum count is a positive whole number');
    }
  }
  if ('default' in descriptor) {
    const problem = checkValue(descriptor, descriptor.default, context);
    if (problem !== null) problems.add(at, `the default is invalid (${problem.code})`);
  }
  const condition = descriptor.visibleIf;
  if (condition !== undefined && (condition.setting === key || !(condition.setting in siblings))) {
    problems.add(at, `visibleIf names no other setting of the schema (${condition.setting})`);
  }
  if ('contrastWith' in descriptor) {
    for (const other of descriptor.contrastWith ?? []) {
      if (other === key || siblings[other]?.kind !== 'color') {
        problems.add(at, `contrastWith names no other color of the schema (${other})`);
      }
    }
  }
}

function settingsManifest(
  where: string,
  schema: SettingsSchema,
  context: ValueContext,
  problems: Problems,
): SettingsManifest {
  for (const [key, descriptor] of Object.entries(schema)) {
    checkDescriptor(where, key, descriptor, schema, context, problems);
  }
  return plain(schema);
}

/** Checks stored overrides against a schema, as presets declare them. */
function checkOverrides(
  where: string,
  schema: SettingsManifest,
  overrides: Readonly<Record<string, unknown>>,
  context: ValueContext,
  problems: Problems,
): void {
  for (const [key, value] of Object.entries(overrides)) {
    const descriptor = schema[key];
    if (descriptor === undefined) {
      problems.add(where, `no setting ${key}`);
      continue;
    }
    const problem = checkValue(descriptor, value, context);
    if (problem !== null) problems.add(`${where}.${key}`, `invalid value (${problem.code})`);
  }
}

function blockManifests(
  sections: readonly AnySectionDefinition[],
  context: ValueContext,
  problems: Problems,
): Record<string, BlockManifest> {
  const definitions = new Map<string, BlockDefinition>();
  const blocks: Record<string, BlockManifest> = {};
  for (const block of sections.flatMap((section) => section.blocks)) {
    const known = definitions.get(block.type);
    if (known !== undefined) {
      if (known !== block) problems.add(`blocks.${block.type}`, 'two blocks share this type');
      continue;
    }
    definitions.set(block.type, block);
    const where = `blocks.${block.type}`;
    if (!TOKEN.test(block.type)) problems.add(where, 'a type is lowercase words joined by hyphens');
    if (block.limit !== undefined && !isPositiveInteger(block.limit)) {
      problems.add(where, 'the limit is a positive whole number');
    }
    blocks[block.type] = {
      name: block.name,
      settings: settingsManifest(`${where}.settings`, block.settings, context, problems),
      limit: block.limit ?? null,
    };
  }
  return blocks;
}

function sectionManifest(
  section: AnySectionDefinition,
  blocks: Readonly<Record<string, BlockManifest>>,
  context: ValueContext,
  problems: Problems,
): SectionManifest {
  const where = `sections.${section.type}`;
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- TOKEN is anchored, and each repetition starts with a hyphen, so it cannot backtrack; the type is the theme author's
  if (!TOKEN.test(section.type)) problems.add(where, 'a type is lowercase words joined by hyphens');
  for (const [name, value] of [
    ['maxBlocks', section.maxBlocks],
    ['maxPerTemplate', section.maxPerTemplate],
  ] as const) {
    if (value !== undefined && !isPositiveInteger(value)) {
      problems.add(where, `${name} is a positive whole number`);
    }
  }
  if (
    section.maxBlocks !== undefined &&
    section.maxBlocks > DEFAULT_TEMPLATE_LIMITS.blocksPerSection
  ) {
    problems.add(
      where,
      `maxBlocks is above the platform's ${String(DEFAULT_TEMPLATE_LIMITS.blocksPerSection)}`,
    );
  }
  for (const place of section.templates ?? []) {
    if (!PLACES.includes(place)) problems.add(where, `no template type or section group ${place}`);
  }
  const settings = settingsManifest(`${where}.settings`, section.settings, context, problems);
  const accepted = section.blocks.map((block) => block.type);
  const presets = section.presets.map((preset, index): PresetManifest => {
    const at = `${where}.presets[${String(index)}]`;
    const full = preset as {
      readonly name: string;
      readonly settings?: Readonly<Record<string, unknown>>;
      readonly blocks?: readonly {
        readonly type: string;
        readonly settings?: Readonly<Record<string, unknown>>;
      }[];
    };
    checkOverrides(`${at}.settings`, settings, full.settings ?? {}, context, problems);
    const presetBlocks = (full.blocks ?? []).map((block, position) => {
      const blockAt = `${at}.blocks[${String(position)}]`;
      const manifest = blocks[block.type];
      if (!accepted.includes(block.type) || manifest === undefined) {
        problems.add(blockAt, `the section accepts no block ${block.type}`);
      } else {
        checkOverrides(
          `${blockAt}.settings`,
          manifest.settings,
          block.settings ?? {},
          context,
          problems,
        );
      }
      return { type: block.type, settings: plain(block.settings ?? {}) };
    });
    const most = Math.min(section.maxBlocks ?? Infinity, DEFAULT_TEMPLATE_LIMITS.blocksPerSection);
    if (presetBlocks.length > most) problems.add(at, 'more blocks than the section allows');
    return { name: full.name, settings: plain(full.settings ?? {}), blocks: presetBlocks };
  });
  return {
    name: section.name,
    ...(section.category === undefined ? {} : { category: section.category }),
    settings,
    blocks: accepted,
    maxBlocks: section.maxBlocks ?? null,
    maxPerTemplate: section.maxPerTemplate ?? null,
    templates: section.templates === undefined ? null : [...section.templates],
    presets,
    loader: section.loader !== undefined,
  };
}

/**
 * The manifest of a theme, or every problem of its definitions: identifiers, versions, defaults,
 * presets, limits and the places sections may go. Its value is plain data that survives a JSON
 * round trip unchanged.
 */
export function buildManifest(
  theme: ThemeInput<SettingsSchema>,
): Result<ThemeManifest, readonly string[]> {
  const problems = new Problems();
  if (!TOKEN.test(theme.name)) problems.add('name', 'lowercase words joined by hyphens');
  const version = SEMVER.exec(theme.version);
  if (version === null) problems.add('version', 'a semantic version such as 1.0.0');
  const major = Number(version?.[1] ?? 0);

  const colorSchemes = theme.colorSchemes === undefined ? null : [...theme.colorSchemes];
  if (colorSchemes !== null) {
    if (colorSchemes.length === 0)
      problems.add('colorSchemes', 'at least one scheme when declared');
    if (new Set(colorSchemes).size !== colorSchemes.length)
      problems.add('colorSchemes', 'unique schemes');
    for (const scheme of colorSchemes) {
      if (!TOKEN.test(scheme))
        problems.add('colorSchemes', `${scheme} is not lowercase words joined by hyphens`);
    }
  }
  const context: ValueContext = { colorSchemes };

  const settings = settingsManifest('settings', theme.settings ?? {}, context, problems);
  const stylePresets = (theme.stylePresets ?? []).map((preset, index) => {
    checkOverrides(
      `stylePresets[${String(index)}].settings`,
      settings,
      preset.settings,
      context,
      problems,
    );
    return { name: preset.name, settings: plain(preset.settings) };
  });

  const blocks = blockManifests(theme.sections, context, problems);
  const sections: Record<string, SectionManifest> = {};
  for (const section of theme.sections) {
    if (section.type in sections) {
      problems.add(`sections.${section.type}`, 'two sections share this type');
      continue;
    }
    sections[section.type] = sectionManifest(section, blocks, context, problems);
  }
  if (theme.sections.length === 0) problems.add('sections', 'a theme has at least one section');

  const migrations = Object.keys(theme.migrations ?? {})
    .map(Number)
    .sort((a, b) => a - b);
  for (const target of migrations) {
    if (!Number.isInteger(target) || target < 2 || target > major) {
      problems.add(
        'migrations',
        `${String(target)} is not a major version from 2 to ${String(major)}`,
      );
    }
  }

  if (problems.list.length > 0) return err(problems.list);
  return ok({
    manifestVersion: MANIFEST_VERSION,
    name: theme.name,
    version: theme.version,
    major,
    settings,
    stylePresets,
    colorSchemes,
    sections,
    blocks,
    migrations,
  });
}

/** What the styles of a theme's elements may name: its color settings. */
export function styleContextOf({ settings }: Pick<ThemeManifest, 'settings'>): StyleContext {
  return {
    themeColors: Object.entries(settings).flatMap(([key, { kind }]) =>
      kind === 'color' ? [key] : [],
    ),
  };
}

/** The manifest as the file a theme's build writes: stable, readable JSON. */
export function serializeManifest(manifest: ThemeManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** Every key of the theme's text that the editor shows: names, labels, hints and options. */
export function themeTextKeys(manifest: ThemeManifest): string[] {
  const settingKeys = (schema: SettingsManifest): string[] =>
    Object.values(schema).flatMap((descriptor) => [
      descriptor.label,
      ...(descriptor.group === undefined ? [] : [`groups.${descriptor.group}`]),
      ...(descriptor.info === undefined ? [] : [descriptor.info]),
      ...('options' in descriptor ? descriptor.options.map(({ label }) => label) : []),
    ]);
  return [
    ...settingKeys(manifest.settings),
    ...manifest.stylePresets.map(({ name }) => name),
    ...(manifest.colorSchemes ?? []).map((scheme) => `colorSchemes.${scheme}`),
    ...Object.values(manifest.sections).flatMap(({ name, presets, settings }) => [
      name,
      ...presets.map((preset) => preset.name),
      ...settingKeys(settings),
    ]),
    ...Object.values(manifest.blocks).flatMap(({ name, settings }) => [
      name,
      ...settingKeys(settings),
    ]),
    // Numbers, such as a choice of columns, read the same in every language.
  ].filter((key) => !/^\d+$/.test(key));
}
