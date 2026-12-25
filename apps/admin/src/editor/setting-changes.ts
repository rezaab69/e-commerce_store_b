// What a change in the inspector does (storefront §12.3; P5.3.3): what is stored of it, what the
// preview can show of it at once, and which fields the API refused.
import { ApiError } from '@sb/api-client';
import type { SettingDescriptor } from '@sb/contracts';
import type { EditorMessage, PreviewTarget } from '@sb/contracts/editor-bridge';

import { baselineOf, storedValues } from '../themes/settings-values.ts';

type Kind = SettingDescriptor['kind'];

/** Settings changed bit by bit, by typing or dragging: a run is saved once it pauses. */
const CONTINUOUS: ReadonlySet<Kind> = new Set<Kind>([
  'text',
  'textarea',
  'richtext',
  'html',
  'css',
  'number',
  'range',
  'color',
  'video_url',
  // Its alt text is typed.
  'image',
]);

export function isContinuous({ kind }: SettingDescriptor): boolean {
  return CONTINUOUS.has(kind);
}

/** What to store for a value of the form: `undefined` for the default or nothing. */
export function toStore(descriptor: SettingDescriptor, value: unknown): unknown {
  return storedValues({ value: descriptor }, { value }).value;
}

/** What a setting is while `stored` is stored for it. */
export function effectiveOf(descriptor: SettingDescriptor, stored: unknown): unknown {
  return stored ?? baselineOf(descriptor);
}

/** The formats the preview shows a section's setting in, where the theme marked it. */
const FORMATS: Readonly<Partial<Record<Kind, 'text' | 'html'>>> = {
  text: 'text',
  textarea: 'text',
  richtext: 'html',
  color_scheme: 'text',
  alignment: 'text',
  spacing: 'text',
};

/** Global settings that styles read; a font waits for the server, which sends its files too. */
const VARIABLES: ReadonlySet<Kind> = new Set<Kind>([
  'color',
  'number',
  'range',
  'checkbox',
  'select',
  'segmented',
  'color_scheme',
  'alignment',
  'spacing',
]);

/**
 * The message that shows a setting's new value in the preview before the server does, or `null`
 * when only the server can. `target` is `null` for a setting of the theme itself.
 */
export function previewMessage(
  target: PreviewTarget | null,
  key: string,
  descriptor: SettingDescriptor,
  value: unknown,
): EditorMessage | null {
  if (target === null) {
    if (!VARIABLES.has(descriptor.kind)) return null;
    const known = typeof value === 'number' || typeof value === 'boolean';
    const shown = known ? value : typeof value === 'string' && value !== '' ? value : null;
    return { type: 'set-theme-vars', settings: { [key]: shown } };
  }
  const format = FORMATS[descriptor.kind];
  return format === undefined || typeof value !== 'string'
    ? null
    : { type: 'patch', target, setting: key, format, value };
}

/** The settings the API refused, by key, with its reason; `path` leads to them in the request. */
export function refusedSettings(error: unknown, path: readonly string[]): Record<string, string> {
  const refused: Record<string, string> = {};
  if (!(error instanceof ApiError)) return refused;
  for (const issue of error.problem?.errors ?? []) {
    // `document.sections.hero.settings.height`, and `[2]` for a segment that is a number.
    const segments = issue.path.replaceAll(/\[(\d+)\]/g, '.$1').split('.');
    const key = segments[path.length];
    if (key !== undefined && path.every((segment, index) => segments[index] === segment)) {
      refused[key] ??= issue.message;
    }
  }
  return refused;
}
