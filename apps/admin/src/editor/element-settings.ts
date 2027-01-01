// A setting of a section or block, changed from the page itself where its text is edited in place
// (P5-WP11; storefront §12.3): the same checks and the same history as the inspector's.
import type { SettingDescriptor } from '@sb/contracts';
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import { changeSetting } from '@sb/theme-sdk/document';

import { settingProblem } from '../themes/settings-values.ts';
import type { ThemeText } from '../themes/theme-text.ts';
import type { EditorStore } from './document-store.ts';
import { effectiveOf, toStore } from './setting-changes.ts';
import { readTemplate } from './structure.ts';
import { isLockedIn } from './style-changes.ts';

interface ElementSetting {
  readonly descriptor: SettingDescriptor;
  /** What it is now, stored or by default. */
  readonly value: unknown;
}

function elementSetting(
  editor: EditorStore,
  text: ThemeText,
  { template, sectionId, blockId }: PreviewTarget,
  key: string,
): ElementSetting | null {
  const section = readTemplate(editor.getState().parts[template]?.document)?.sections[sectionId];
  const instance = blockId === null ? section : section?.blocks?.[blockId];
  if (instance === undefined) return null;
  const kinds = text.manifest[blockId === null ? 'sections' : 'blocks'];
  const descriptor = kinds[instance.type]?.settings[key];
  if (descriptor === undefined) return null;
  return { descriptor, value: effectiveOf(descriptor, instance.settings?.[key]) };
}

/** How the preview edits a text in place; `null` for what only the inspector can edit. */
export function editableText(
  editor: EditorStore,
  text: ThemeText,
  target: PreviewTarget,
  key: string,
): {
  readonly value: string;
  readonly multiline: boolean;
  readonly maxLength: number | null;
} | null {
  if (isLockedIn(editor.getState().parts[target.template]?.document, target)) return null;
  const setting = elementSetting(editor, text, target, key);
  if (setting === null) return null;
  const { descriptor, value } = setting;
  if (descriptor.kind !== 'text' && descriptor.kind !== 'textarea') return null;
  // Not a text of its own: the store's data shows there.
  if (value !== null && value !== undefined && typeof value !== 'string') return null;
  return {
    value: typeof value === 'string' ? value : '',
    multiline: descriptor.kind === 'textarea',
    maxLength: descriptor.maxLength,
  };
}

/** Stores a text that was edited in place; whether it could be. */
export function storeText(
  editor: EditorStore,
  text: ThemeText,
  target: PreviewTarget,
  key: string,
  value: string,
): boolean {
  const setting = elementSetting(editor, text, target, key);
  if (setting === null || settingProblem(setting.descriptor, value) !== null) return false;
  const template = readTemplate(editor.getState().parts[target.template]?.document);
  const change =
    template === null
      ? null
      : changeSetting(template, target, key, toStore(setting.descriptor, value));
  if (change === null) return false;
  return editor
    .getState()
    .change(target.template, change.patch, `text-${JSON.stringify([target, key])}`);
}
