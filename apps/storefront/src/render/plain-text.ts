// Text for search engines and link previews from a product's or collection's rich text: tags
// dropped, the entities a sanitized document uses decoded, white space collapsed, and cut at a word
// to fit a description.

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Block-level ends become spaces, so that two paragraphs do not run their words together. */
const TAG = /<[^>]*>/gu;
const ENTITY = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/giu;

function decodeEntity(whole: string, decimal?: string, hex?: string, name?: string): string {
  const code =
    decimal === undefined
      ? hex === undefined
        ? null
        : Number.parseInt(hex, 16)
      : Number.parseInt(decimal, 10);
  if (code !== null) {
    return code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : whole;
  }
  return NAMED_ENTITIES[name?.toLowerCase() ?? ''] ?? whole;
}

/** The text of sanitized HTML, on one line. */
export function plainText(html: string): string {
  return html.replace(TAG, ' ').replace(ENTITY, decodeEntity).replace(/\s+/gu, ' ').trim();
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The characters of `text` as a reader counts them: an emoji with its modifiers is one. */
export function charactersOf(text: string): string[] {
  return Array.from(graphemes.segment(text), ({ segment }) => segment);
}

/**
 * At most `max` characters of `text`, cut after the last whole word that fits and ended with `…`;
 * a single word longer than `max` is cut where it must be.
 */
export function excerpt(text: string, max: number): string {
  const characters = charactersOf(text);
  if (characters.length <= max) return text;
  const kept = characters.slice(0, max - 1).join('');
  const space = kept.lastIndexOf(' ');
  const cut = space > 0 ? kept.slice(0, space) : kept;
  return `${cut.replace(/[\s,.;:–—-]+$/u, '')}…`;
}
