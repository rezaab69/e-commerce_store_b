// A merchant's own fields (CAT-010): what a definition may say, and what a value of each type is.
import type { Uuid } from '@sb/core';

/** The same lists as the contract's (`@sb/contracts` metafields). */
export type MetafieldOwner = 'product' | 'variant' | 'collection' | 'customer' | 'order';
export type MetafieldType =
  | 'text'
  | 'multiline_text'
  | 'rich_text'
  | 'number'
  | 'boolean'
  | 'date'
  | 'color'
  | 'url'
  | 'image';
export type MetafieldValue = string | number | boolean;

export interface MetafieldRules {
  /** Of a number, or of the length of a text. */
  readonly min: number | null;
  readonly max: number | null;
  /** Of a text: a value is one of them. None: any. */
  readonly choices: readonly string[];
}

export interface MetafieldDefinition {
  readonly id: Uuid;
  readonly ownerType: MetafieldOwner;
  readonly key: string;
  readonly type: MetafieldType;
  readonly name: string;
  readonly description: string;
  readonly rules: MetafieldRules;
  /** Whether shoppers can be shown the values. */
  readonly isVisible: boolean;
  readonly version: number;
}

/** Owners shoppers never see: their fields cannot be shown either. */
const PRIVATE_OWNERS: ReadonlySet<MetafieldOwner> = new Set(['customer', 'order']);

const TEXT_MAX_LENGTHS: Readonly<Partial<Record<MetafieldType, number>>> = {
  text: 500,
  multiline_text: 5_000,
  rich_text: 20_000,
};
const URL_MAX_LENGTH = 2_048;
const BOUNDED: ReadonlySet<MetafieldType> = new Set([
  'text',
  'multiline_text',
  'rich_text',
  'number',
]);

export interface MetafieldIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

/** What is wrong with a definition beyond its shape. */
export function definitionIssues({
  ownerType,
  type,
  rules,
  isVisible,
}: Pick<
  MetafieldDefinition,
  'ownerType' | 'type' | 'rules' | 'isVisible'
>): readonly MetafieldIssue[] {
  const issues: MetafieldIssue[] = [];
  const { min, max, choices } = rules;
  if (isVisible && PRIVATE_OWNERS.has(ownerType)) {
    issues.push({
      path: 'isVisible',
      code: 'not_allowed',
      message: 'The data of customers and orders is never public.',
    });
  }
  if (!BOUNDED.has(type) && (min !== null || max !== null)) {
    issues.push({ path: 'rules.min', code: 'not_allowed', message: 'This type has no bounds.' });
  }
  const isLength = type !== 'number';
  for (const [path, bound] of [
    ['rules.min', min],
    ['rules.max', max],
  ] as const) {
    if (bound === null || !BOUNDED.has(type) || !isLength) continue;
    if (!Number.isInteger(bound) || bound < 0 || bound > (TEXT_MAX_LENGTHS[type] ?? 0)) {
      issues.push({ path, code: 'invalid_value', message: 'Not a length this type can have.' });
    }
  }
  if (min !== null && max !== null && max < min) {
    issues.push({ path: 'rules.max', code: 'below_minimum', message: 'Below the minimum.' });
  }
  if (choices.length > 0 && type !== 'text') {
    issues.push({
      path: 'rules.choices',
      code: 'not_allowed',
      message: 'Only a text can have choices.',
    });
  }
  if (new Set(choices).size !== choices.length) {
    issues.push({ path: 'rules.choices', code: 'duplicate', message: 'A choice is there twice.' });
  }
  return issues;
}

type Checked =
  | { readonly ok: true; readonly value: MetafieldValue | null }
  | { readonly ok: false; readonly code: string; readonly message: string };

const refused = (code: string, message: string): Checked => ({ ok: false, code, message });

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COLOR = /^#[0-9a-f]{6}$/;

function isDate(text: string): boolean {
  if (!DATE.test(text)) return false;
  const at = new Date(`${text}T00:00:00.000Z`);
  // `2026-02-30` would become the second of March.
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(text);
}

function isWebAddress(text: string): boolean {
  if (text.length > URL_MAX_LENGTH || !URL.canParse(text)) return false;
  return ['http:', 'https:'].includes(new URL(text).protocol);
}

function checkLength({ type, rules }: MetafieldDefinition, text: string): Checked {
  const { length } = Array.from(text);
  const most = Math.min(rules.max ?? Infinity, TEXT_MAX_LENGTHS[type] ?? Infinity);
  if (length > most) return refused('too_big', `At most ${String(most)} characters.`);
  if (length < (rules.min ?? 0)) {
    return refused('too_small', `At least ${String(rules.min)} characters.`);
  }
  return { ok: true, value: text };
}

/**
 * A value as it is stored: `null` for an empty text, which is no value. `sanitize` makes HTML safe
 * before it is measured. Whether an image exists is asked of the media library, by the caller.
 */
export function checkMetafield(
  definition: MetafieldDefinition,
  value: MetafieldValue,
  sanitize: (html: string) => string,
): Checked {
  const { type, rules } = definition;
  if (type === 'number') {
    if (typeof value !== 'number') return refused('invalid_type', 'Not a number.');
    if (rules.min !== null && value < rules.min) {
      return refused('too_small', `At least ${String(rules.min)}.`);
    }
    if (rules.max !== null && value > rules.max) {
      return refused('too_big', `At most ${String(rules.max)}.`);
    }
    return { ok: true, value };
  }
  if (type === 'boolean') {
    return typeof value === 'boolean'
      ? { ok: true, value }
      : refused('invalid_type', 'Not a yes or no.');
  }
  if (typeof value !== 'string') return refused('invalid_type', 'Not a text.');
  if (type === 'rich_text') {
    const html = sanitize(value);
    return html.trim() === '' ? { ok: true, value: null } : checkLength(definition, html);
  }
  const text = value.trim();
  if (text === '') return { ok: true, value: null };
  switch (type) {
    case 'text':
      if (/\p{Cc}/u.test(text)) return refused('invalid_format', 'One line of text.');
      return rules.choices.length > 0 && !rules.choices.includes(text)
        ? refused('invalid_value', 'Not one of the choices.')
        : checkLength(definition, text);
    case 'multiline_text':
      return checkLength(definition, text.replaceAll('\r\n', '\n'));
    case 'date':
      return isDate(text) ? { ok: true, value: text } : refused('invalid_format', 'Not a date.');
    case 'color': {
      const color = text.toLowerCase();
      return COLOR.test(color)
        ? { ok: true, value: color }
        : refused('invalid_format', 'Not a color such as #1a2b3c.');
    }
    case 'url':
      return isWebAddress(text)
        ? { ok: true, value: text }
        : refused('invalid_format', 'Not an address that begins with https://.');
    case 'image':
      return { ok: true, value: text };
  }
}
