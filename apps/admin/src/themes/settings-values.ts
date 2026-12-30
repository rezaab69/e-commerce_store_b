// The values of a settings form (P3.6.3): every setting of a schema filled in, from what is stored,
// a style preset, the default or nothing; and back to what is stored, only what differs from the
// defaults (THM-004). The checks catch in the form what the API would refuse; the API checks
// again, with the theme's own rules.
import { SETTING_VIDEO_HOSTS, type SettingDescriptor, type SettingsSchemaOf } from '@sb/contracts';
import {
  contrastPartners,
  contrastRatio,
  type CssConstruct,
  forbiddenCss,
  MIN_TEXT_CONTRAST,
  sourceKeyOf,
} from '@sb/theme-sdk/document';

export type SettingValues = Readonly<Record<string, unknown>>;

const HEX_COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STEP_TOLERANCE = 1e-9;

/** What a setting holds when nothing is stored and it has no default. */
function emptyOf(descriptor: SettingDescriptor): unknown {
  switch (descriptor.kind) {
    case 'text':
    case 'textarea':
    case 'richtext':
    case 'html':
    case 'css':
    case 'color':
    case 'color_scheme':
    case 'font':
    case 'video_url':
      return '';
    case 'product_list':
    case 'collection_list':
      return [];
    case 'checkbox':
      return false;
    case 'number':
    case 'range':
    case 'select':
    case 'segmented':
    case 'alignment':
    case 'spacing':
    case 'date_time':
    case 'image':
    case 'link':
    case 'product':
    case 'collection':
    case 'page':
    case 'blog':
    case 'menu':
    case 'app_block':
      return null;
  }
}

/** What a setting is while nothing is stored for it. */
export function baselineOf(descriptor: SettingDescriptor): unknown {
  return 'default' in descriptor && descriptor.default !== undefined
    ? descriptor.default
    : emptyOf(descriptor);
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || (Array.isArray(value) && value.length === 0);
}

/** Every setting's value: stored, else the default, else empty. */
export function effectiveValues(
  schema: SettingsSchemaOf,
  stored: SettingValues,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(schema).map(([key, descriptor]) => [key, stored[key] ?? baselineOf(descriptor)]),
  );
}

/** What to store: the values that differ from their defaults, without empty ones. */
export function storedValues(
  schema: SettingsSchemaOf,
  values: SettingValues,
): Record<string, unknown> {
  const stored: Record<string, unknown> = {};
  for (const [key, descriptor] of Object.entries(schema)) {
    const value = values[key];
    if (isEmpty(value)) continue;
    // A value equal to its default is not stored, and a cleared one without a default neither.
    if (JSON.stringify(value) === JSON.stringify(baselineOf(descriptor))) continue;
    if (value === '' && !('default' in descriptor && descriptor.default !== undefined)) continue;
    stored[key] = value;
  }
  return stored;
}

/** Whether a setting with a default holds something else, which it can be reset from. */
export function isChanged(descriptor: SettingDescriptor, value: unknown): boolean {
  return (
    'default' in descriptor &&
    descriptor.default !== undefined &&
    JSON.stringify(value) !== JSON.stringify(descriptor.default)
  );
}

interface ContrastProblem {
  readonly partner: string;
  readonly ratio: number;
}

/** The colors that the color `key` is too close to for text to be read (WCAG AA). */
export function contrastProblems(
  schema: SettingsSchemaOf,
  values: SettingValues,
  key: string,
): ContrastProblem[] {
  const color = values[key];
  if (typeof color !== 'string') return [];
  return contrastPartners(schema, key).flatMap((partner) => {
    const other = values[partner];
    const ratio = typeof other === 'string' ? contrastRatio(color, other) : null;
    return ratio === null || ratio >= MIN_TEXT_CONTRAST ? [] : [{ partner, ratio }];
  });
}

/** The keys to show: those without `visibleIf`, or whose sibling has the value it names. */
export function visibleSettings(
  schema: SettingsSchemaOf,
  keys: readonly string[],
  values: SettingValues,
): string[] {
  return keys.filter((key) => {
    const condition = schema[key]?.visibleIf;
    if (condition === undefined) return true;
    const value = values[condition.setting];
    // What custom data will be is not known here.
    return value === condition.equals || sourceKeyOf(value) !== null;
  });
}

export type SettingProblem =
  | { readonly code: 'invalid_format' }
  | { readonly code: 'video_host' }
  | { readonly code: 'css_not_allowed'; readonly construct: CssConstruct }
  | { readonly code: 'too_long'; readonly maximum: number }
  | { readonly code: 'too_small'; readonly minimum: number }
  | { readonly code: 'too_big'; readonly maximum: number }
  | { readonly code: 'not_on_step'; readonly step: number }
  | { readonly code: 'too_many'; readonly maximum: number };

function numberProblem(
  value: unknown,
  {
    min,
    max,
    step,
  }: { min?: number | undefined; max?: number | undefined; step?: number | undefined },
): SettingProblem | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return { code: 'invalid_format' };
  if (min !== undefined && value < min) return { code: 'too_small', minimum: min };
  if (max !== undefined && value > max) return { code: 'too_big', maximum: max };
  if (step !== undefined) {
    const steps = (value - (min ?? 0)) / step;
    if (Math.abs(steps - Math.round(steps)) > STEP_TOLERANCE) return { code: 'not_on_step', step };
  }
  return null;
}

function videoProblem(value: unknown): SettingProblem | null {
  if (value === '' || value === null) return null;
  if (typeof value !== 'string' || !URL.canParse(value)) return { code: 'invalid_format' };
  const url = new URL(value);
  if (url.protocol !== 'https:') return { code: 'invalid_format' };
  return (SETTING_VIDEO_HOSTS as readonly string[]).includes(url.hostname)
    ? null
    : { code: 'video_host' };
}

function cssProblem(value: unknown, maximum: number): SettingProblem | null {
  if (typeof value !== 'string') return null;
  if (value.length > maximum) return { code: 'too_long', maximum };
  const construct = forbiddenCss(value);
  return construct === null ? null : { code: 'css_not_allowed', construct };
}

/** The problem of a value the form holds, or `null`; an empty value is never one. */
export function settingProblem(
  descriptor: SettingDescriptor,
  value: unknown,
): SettingProblem | null {
  // The key of a field is chosen, never typed.
  if (sourceKeyOf(value) !== null) return null;
  switch (descriptor.kind) {
    case 'text':
    case 'textarea':
    case 'richtext':
    case 'html':
      return typeof value === 'string' && value.length > descriptor.maxLength
        ? { code: 'too_long', maximum: descriptor.maxLength }
        : null;
    case 'css':
      return cssProblem(value, descriptor.maxLength);
    case 'number':
    case 'range':
      return numberProblem(value, descriptor);
    case 'color':
      return value === '' || (typeof value === 'string' && HEX_COLOR.test(value))
        ? null
        : { code: 'invalid_format' };
    case 'font':
      return value === '' || (typeof value === 'string' && TOKEN.test(value))
        ? null
        : { code: 'invalid_format' };
    case 'video_url':
      return videoProblem(value);
    case 'product_list':
    case 'collection_list':
      return Array.isArray(value) && value.length > descriptor.max
        ? { code: 'too_many', maximum: descriptor.max }
        : null;
    case 'checkbox':
    case 'select':
    case 'segmented':
    case 'color_scheme':
    case 'alignment':
    case 'spacing':
    case 'date_time':
    case 'image':
    case 'link':
    case 'product':
    case 'collection':
    case 'page':
    case 'blog':
    case 'menu':
    case 'app_block':
      return null;
  }
}

/** A label of the manifest in the theme's text: a dotted path into it, or else the text itself. */
export function labelOf(messages: SettingValues, label: string): string {
  const found = label
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        typeof value === 'object' && value !== null && Object.hasOwn(value, key)
          ? Reflect.get(value, key)
          : undefined,
      messages,
    );
  return typeof found === 'string' ? found : label;
}
