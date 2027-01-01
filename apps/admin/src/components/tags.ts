// Tags as the forms keep them: words between commas, in one text (`wholesale, vip`), which their
// requests are made of. The field shows each as a chip (tags-field.tsx).
import { splitValues } from '../catalog/product-form.ts';

const COMMA = /[,،]/u;

/** The tags of a text, each once: case tells none apart, and the first spelling stays. */
export function tagsOfText(text: string): string[] {
  return splitValues(text.split(COMMA).join(','));
}

/** What is typed, split at its commas: whole tags, and what is still being written. */
export function typedTags(text: string): { readonly whole: string[]; readonly draft: string } {
  const parts = text.split(COMMA);
  const draft = (parts.pop() ?? '').trimStart();
  return { whole: tagsOfText(parts.join(',')), draft };
}

/** The form's text of these tags, with the one being written at its end: nothing typed is lost. */
export function textOfTags(tags: readonly string[], draft = ''): string {
  return [...tags, ...(draft.trim() === '' ? [] : [draft.trim()])].join(', ');
}
