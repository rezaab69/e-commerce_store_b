// What a template document may store for each setting (storefront §4, §5 rule 5): the checks the
// validator applies on every write, and the runtime applies again before trusting a stored value.
import { isFontId } from '@sb/contracts';
import { ID_PREFIXES } from '@sb/core';

import { forbiddenCss } from './document/custom-css.ts';
import { isSourceValue, SOURCE_TYPES, sourceKeyOf } from './sources.ts';
import {
  ALIGNMENTS,
  FIXED_LINKS,
  LINKED_RESOURCES,
  type ResourceKind,
  type SettingDescriptor,
  SPACING_SCALE,
  VIDEO_HOSTS,
} from './settings.ts';

/** Why a stored value is refused, with what the refusal needs to be explained. */
export interface ValueProblem {
  readonly code:
    | 'invalid_type'
    | 'too_long'
    | 'too_small'
    | 'too_big'
    | 'not_on_step'
    | 'not_an_option'
    | 'invalid_format'
    | 'host_not_allowed'
    | 'css_not_allowed'
    | 'too_many'
    | 'duplicate'
    | 'unknown_key'
    /** The setting cannot show custom data, or nothing on this page has any. */
    | 'source_not_allowed';
  /** Under the setting's own path, for problems inside a structured value. */
  readonly path?: readonly (string | number)[];
  readonly params?: Readonly<Record<string, string | number>>;
}

/** What the theme declares beyond a setting's own descriptor. */
export interface ValueContext {
  /** The color schemes of the theme, if it declares any. */
  readonly colorSchemes: readonly string[] | null;
  /** Whether settings may show the custom data of the page's resource (`sources.ts`). */
  readonly sources?: boolean;
}

/** A TypeID's suffix: 26 base32 digits, the first at most 7 (data model §1.2). */
const TYPE_ID_SUFFIX = '[0-7][0-9a-hjkmnp-tv-z]{25}';

const RESOURCE_PREFIXES: Readonly<Record<ResourceKind | 'media', string>> = {
  product: ID_PREFIXES.product,
  collection: ID_PREFIXES.collection,
  page: ID_PREFIXES.page,
  blog: ID_PREFIXES.blog,
  menu: ID_PREFIXES.menu,
  media: ID_PREFIXES.media,
};

const ID_PATTERNS = Object.fromEntries(
  Object.entries(RESOURCE_PREFIXES).map(([kind, prefix]) => [
    kind,
    new RegExp(`^${prefix}_${TYPE_ID_SUFFIX}$`),
  ]),
) as Readonly<Record<ResourceKind | 'media', RegExp>>;

const HEX_COLOR = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** An instant in UTC, to the second or the millisecond. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
/** An app and the handle of one of its blocks (ADR-030). */
const APP_BLOCK = /^app_[0-7][0-9a-hjkmnp-tv-z]{25}\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const URL_MAX_LENGTH = 2_048;
const ALT_MAX_LENGTH = 512;
/** Steps are compared with this tolerance, so that 0.1 + 0.2 is on a step of 0.1. */
const STEP_TOLERANCE = 1e-9;

/** Whether `value` is the identifier of a resource of `kind`. */
export function isResourceId(kind: ResourceKind | 'media', value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERNS[kind].test(value);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unknownKeys(
  value: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
): ValueProblem | null {
  const extra = Object.keys(value).find((key) => !allowed.includes(key));
  return extra === undefined ? null : { code: 'unknown_key', path: [extra] };
}

function checkNumber(
  value: unknown,
  {
    min,
    max,
    step,
  }: { min?: number | undefined; max?: number | undefined; step?: number | undefined },
): ValueProblem | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return { code: 'invalid_type' };
  if (min !== undefined && value < min) return { code: 'too_small', params: { minimum: min } };
  if (max !== undefined && value > max) return { code: 'too_big', params: { maximum: max } };
  if (step !== undefined) {
    const steps = (value - (min ?? 0)) / step;
    if (Math.abs(steps - Math.round(steps)) > STEP_TOLERANCE) {
      return { code: 'not_on_step', params: { step } };
    }
  }
  return null;
}

/** An address a link may go to: the web, email, telephone, or a path of the store. */
function isLinkAddress(url: string): boolean {
  if (url.length > URL_MAX_LENGTH) return false;
  if (url.startsWith('/')) return !url.startsWith('//') && !url.includes('\\');
  if (!URL.canParse(url)) return false;
  return ['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(url).protocol);
}

function checkVideoUrl(value: unknown): ValueProblem | null {
  if (typeof value !== 'string') return { code: 'invalid_type' };
  if (value.length > URL_MAX_LENGTH || !URL.canParse(value)) return { code: 'invalid_format' };
  const url = new URL(value);
  if (url.protocol !== 'https:') return { code: 'invalid_format' };
  return (VIDEO_HOSTS as readonly string[]).includes(url.hostname)
    ? null
    : { code: 'host_not_allowed' };
}

export function checkImage(value: unknown): ValueProblem | null {
  if (!isRecord(value)) return { code: 'invalid_type' };
  const extra = unknownKeys(value, ['mediaId', 'alt', 'focalPoint']);
  if (extra !== null) return extra;
  if (!isResourceId('media', value.mediaId)) return { code: 'invalid_format', path: ['mediaId'] };
  const alt = value.alt;
  if (alt !== undefined) {
    if (typeof alt !== 'string') return { code: 'invalid_type', path: ['alt'] };
    if (alt.length > ALT_MAX_LENGTH) {
      return { code: 'too_long', path: ['alt'], params: { maximum: ALT_MAX_LENGTH } };
    }
  }
  const focalPoint = value.focalPoint;
  if (focalPoint !== undefined) {
    if (!isRecord(focalPoint)) return { code: 'invalid_type', path: ['focalPoint'] };
    const extraPoint = unknownKeys(focalPoint, ['x', 'y']);
    if (extraPoint !== null)
      return { ...extraPoint, path: ['focalPoint', ...(extraPoint.path ?? [])] };
    for (const axis of ['x', 'y'] as const) {
      const problem = checkNumber(focalPoint[axis], { min: 0, max: 1 });
      if (problem !== null) return { ...problem, path: ['focalPoint', axis] };
    }
  }
  return null;
}

function checkLink(value: unknown): ValueProblem | null {
  if (!isRecord(value)) return { code: 'invalid_type' };
  const type = value.type;
  if (type === 'url') {
    const extra = unknownKeys(value, ['type', 'url']);
    if (extra !== null) return extra;
    const url = value.url;
    if (typeof url !== 'string') return { code: 'invalid_type', path: ['url'] };
    return isLinkAddress(url) ? null : { code: 'invalid_format', path: ['url'] };
  }
  if ((FIXED_LINKS as readonly unknown[]).includes(type)) return unknownKeys(value, ['type']);
  const resource = LINKED_RESOURCES.find((kind) => kind === type);
  if (resource === undefined) return { code: 'not_an_option', path: ['type'] };
  const extra = unknownKeys(value, ['type', 'id']);
  if (extra !== null) return extra;
  return isResourceId(resource, value.id) ? null : { code: 'invalid_format', path: ['id'] };
}

function checkResourceList(kind: ResourceKind, max: number, value: unknown): ValueProblem | null {
  if (!Array.isArray(value)) return { code: 'invalid_type' };
  if (value.length > max) return { code: 'too_many', params: { maximum: max } };
  const seen = new Set<unknown>();
  for (const [index, item] of value.entries()) {
    if (!isResourceId(kind, item)) return { code: 'invalid_format', path: [index] };
    if (seen.has(item)) return { code: 'duplicate', path: [index] };
    seen.add(item);
  }
  return null;
}

/**
 * Checks a stored value against its setting: its type, bounds, format and options. `null` means
 * the value may be stored. Resource identifiers are checked for their form only: a reference to a
 * resource that no longer exists renders the section's empty state (storefront §5, rule 3).
 */
export function checkValue(
  descriptor: SettingDescriptor,
  value: unknown,
  context: ValueContext,
): ValueProblem | null {
  if (sourceKeyOf(value) !== null) {
    if (context.sources !== true || SOURCE_TYPES[descriptor.kind] === undefined) {
      return { code: 'source_not_allowed' };
    }
    return isSourceValue(value) ? null : { code: 'invalid_format', path: ['metafield'] };
  }
  switch (descriptor.kind) {
    case 'text':
    case 'textarea':
    case 'richtext':
    case 'html':
      if (typeof value !== 'string') return { code: 'invalid_type' };
      return value.length > descriptor.maxLength
        ? { code: 'too_long', params: { maximum: descriptor.maxLength } }
        : null;
    case 'css': {
      if (typeof value !== 'string') return { code: 'invalid_type' };
      if (value.length > descriptor.maxLength) {
        return { code: 'too_long', params: { maximum: descriptor.maxLength } };
      }
      const construct = forbiddenCss(value);
      return construct === null ? null : { code: 'css_not_allowed', params: { construct } };
    }
    case 'number':
    case 'range':
      return checkNumber(value, descriptor);
    case 'checkbox':
      return typeof value === 'boolean' ? null : { code: 'invalid_type' };
    case 'select':
    case 'segmented':
      if (typeof value !== 'string') return { code: 'invalid_type' };
      return descriptor.options.some((option) => option.value === value)
        ? null
        : { code: 'not_an_option' };
    case 'alignment':
    case 'spacing': {
      if (typeof value !== 'string') return { code: 'invalid_type' };
      const scale: readonly string[] = descriptor.kind === 'alignment' ? ALIGNMENTS : SPACING_SCALE;
      return scale.includes(value) ? null : { code: 'not_an_option' };
    }
    case 'color':
      if (typeof value !== 'string') return { code: 'invalid_type' };
      return HEX_COLOR.test(value) ? null : { code: 'invalid_format' };
    case 'color_scheme':
      if (typeof value !== 'string') return { code: 'invalid_type' };
      if (context.colorSchemes !== null) {
        return context.colorSchemes.includes(value) ? null : { code: 'not_an_option' };
      }
      return TOKEN.test(value) ? null : { code: 'invalid_format' };
    case 'font':
      if (typeof value !== 'string') return { code: 'invalid_type' };
      if (!TOKEN.test(value)) return { code: 'invalid_format' };
      return isFontId(value) ? null : { code: 'not_an_option' };
    case 'date_time':
      if (typeof value !== 'string') return { code: 'invalid_type' };
      return INSTANT.test(value) && !Number.isNaN(Date.parse(value))
        ? null
        : { code: 'invalid_format' };
    case 'image':
      return checkImage(value);
    case 'video_url':
      return checkVideoUrl(value);
    case 'link':
      return checkLink(value);
    case 'app_block':
      if (typeof value !== 'string') return { code: 'invalid_type' };
      return APP_BLOCK.test(value) ? null : { code: 'invalid_format' };
    case 'product':
    case 'collection':
    case 'page':
    case 'blog':
    case 'menu':
      if (typeof value !== 'string') return { code: 'invalid_type' };
      return isResourceId(descriptor.kind, value) ? null : { code: 'invalid_format' };
    case 'product_list':
      return checkResourceList('product', descriptor.max, value);
    case 'collection_list':
      return checkResourceList('collection', descriptor.max, value);
  }
}
