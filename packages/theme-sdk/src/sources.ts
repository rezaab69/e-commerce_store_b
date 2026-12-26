// Settings that show the custom data of the page's product or collection (CAT-010; storefront §5,
// rule 6): instead of a value of its own, a setting of a section or block may store the key of a
// field the store defined, and shows what the resource holds in it, or else its default.
import { METAFIELD_KEY_PATTERN, type MetafieldType } from '@sb/contracts';

import type { StorefrontImage } from './data/types.ts';
import type { SettingKind } from './settings.ts';

/** What a setting stores to show the field with this key. */
export interface SourceValue {
  readonly metafield: string;
}

/** The types of field each kind of setting can show; none for a kind that is not here. */
export const SOURCE_TYPES: Readonly<Partial<Record<SettingKind, readonly MetafieldType[]>>> = {
  text: ['text', 'multiline_text', 'number', 'date', 'url'],
  textarea: ['text', 'multiline_text', 'number', 'date', 'url'],
  richtext: ['rich_text', 'text', 'multiline_text'],
  number: ['number'],
  range: ['number'],
  checkbox: ['boolean'],
  color: ['color'],
  image: ['image'],
  link: ['url'],
  video_url: ['url'],
};

/** Whether templates of this type show a resource that has custom data for sections to read. */
export function hasSources(templateType: string): boolean {
  return templateType === 'product' || templateType === 'collection';
}

/** The key a stored value names, whatever it is; `null` for a value of the setting's own. */
export function sourceKeyOf(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || !('metafield' in value)) return null;
  const key = value.metafield;
  return typeof key === 'string' ? key : '';
}

/** Whether `value` is nothing but the key of a field. */
export function isSourceValue(value: unknown): value is SourceValue {
  const key = sourceKeyOf(value);
  return (
    key !== null && METAFIELD_KEY_PATTERN.test(key) && Object.keys(value as object).length === 1
  );
}

/** What the page's resource holds in a field, as the runtime looked it up. */
export interface SourceData {
  readonly type: MetafieldType;
  readonly value: string | number | boolean;
  /** The value as a reader of the store's language is shown it. */
  readonly text: string;
  /** Of the type `image`. */
  readonly image: StorefrontImage | null;
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Plain text as rich text: a paragraph for each part between empty lines. */
function paragraphsOf(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => part.replaceAll(/[&<>"']/g, (character) => ESCAPES[character] ?? character))
    .map((part) => `<p>${part.replaceAll('\n', '<br>')}</p>`)
    .join('');
}

/**
 * What a setting of `kind` stores that shows the same as the field, or `undefined` when the kind
 * cannot show a field of this type. An image is not stored by its address: it is `data.image`.
 */
export function valueOfSource(kind: SettingKind, data: SourceData): unknown {
  if (SOURCE_TYPES[kind]?.includes(data.type) !== true) return undefined;
  if (kind === 'text' || kind === 'textarea') return data.text;
  if (kind === 'richtext') {
    // Rich text was sanitized when the field was saved, as every description is.
    return data.type === 'rich_text' ? data.value : paragraphsOf(data.text);
  }
  return kind === 'link' ? { type: 'url', url: data.value } : data.value;
}
