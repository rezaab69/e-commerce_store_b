// HTML of the first-party pages, written as text (storefront §10): a value in the template is
// escaped unless it is HTML of this module's own, so nothing a shopper or a merchant wrote can
// become markup.
import { escapeHtml } from '../platform-page.ts';

export class Html {
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }
}

type Value = Html | string | number | null | readonly Html[];

function rendered(value: Value): string {
  if (value === null) return '';
  if (value instanceof Html) return value.text;
  if (typeof value === 'object') return value.map(({ text }) => text).join('');
  return escapeHtml(String(value));
}

/**
 * Not named `html`, whose templates Prettier lays out: whitespace shows in a page, and the
 * stylesheet's hash covers every character. Attribute values must be quoted in the template:
 * escaping covers both kinds of quote.
 */
export function markup(parts: TemplateStringsArray, ...values: readonly Value[]): Html {
  return new Html(parts.map((part, index) => part + rendered(values[index] ?? null)).join(''));
}
