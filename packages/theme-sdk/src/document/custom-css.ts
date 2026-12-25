// What a store's own CSS may hold (storefront §15; THM-012, P5.5.4). It is refused, never changed
// in silence, for what would load more styles, run a script in some browser, end the `<style>`
// element, or fetch over anything but HTTPS. The API checks it on every write, the admin's form
// while it is typed, and the storefront once more before it renders it.

/** What custom CSS holds that it may not. */
export type CssConstruct =
  | '@import'
  | 'expression()'
  | 'behavior'
  | '-moz-binding'
  | 'javascript:'
  | '</style'
  | '<!--'
  | 'url()';

/** The longest custom CSS, in characters. */
export const CUSTOM_CSS_MAX_LENGTH = 50_000;

const HEX = /[0-9a-f]/i;

/** The character an escape at `index` (after its backslash) stands for, and where it ends. */
function unescapeAt(css: string, index: number): { readonly text: string; readonly end: number } {
  let end = index;
  while (end < css.length && end < index + 6 && HEX.test(css.charAt(end))) end += 1;
  // An escaped line break in a string stands for nothing; any other character for itself.
  if (end === index) {
    const next = css.charAt(index);
    return { text: next === '\n' ? '' : next, end: index + 1 };
  }
  const code = Number.parseInt(css.slice(index, end), 16);
  const text = code === 0 || code > 0x10_ff_ff ? '\u{fffd}' : String.fromCodePoint(code);
  // One white space after a hexadecimal escape belongs to it.
  return { text, end: /\s/.test(css.charAt(end)) ? end + 1 : end };
}

/** The CSS as a browser reads it: without comments, its escapes resolved, in lower case. */
function normalized(css: string): string {
  const input = css.replaceAll(/\r\n?|\f/g, '\n');
  let text = '';
  let quote = '';
  let index = 0;
  while (index < input.length) {
    const char = input.charAt(index);
    if (char === '\\') {
      const { text: meant, end } = unescapeAt(input, index + 1);
      text += meant;
      index = end;
      continue;
    }
    if (quote === '' && char === '/' && input.charAt(index + 1) === '*') {
      const end = input.indexOf('*/', index + 2);
      index = end === -1 ? input.length : end + 2;
      // Two words that a comment parts stay parted.
      text += ' ';
      continue;
    }
    if (quote === '' ? char === '"' || char === "'" : char === quote || char === '\n') {
      quote = quote === '' ? char : '';
    }
    text += char;
    index += 1;
  }
  return text.toLowerCase();
}

const FORBIDDEN: readonly (readonly [CssConstruct, RegExp])[] = [
  ['@import', /@\s*import/],
  ['expression()', /expression\s*\(/],
  ['behavior', /(?<![-\w])behavior\s*:/],
  ['-moz-binding', /-moz-binding/],
  ['javascript:', /(?:javascript|vbscript|livescript)\s*:/],
];

/** What `</style` and the like would do is up to the HTML parser, which knows no CSS. */
const MARKUP: readonly (readonly [CssConstruct, RegExp])[] = [
  ['</style', /<\/\s*style/i],
  ['<!--', /<!--/],
];

const ADDRESS = /url\(\s*["']?\s*([^"')]*)/g;

/** An address a style may load from: HTTPS, the store itself, or an image or font in the text. */
function mayLoad(address: string): boolean {
  const scheme = /^([a-z][a-z0-9+.-]*):/.exec(address)?.[1];
  if (scheme === undefined) return true;
  return scheme === 'https' || /^data:(?:image|font)\//.test(address);
}

/** The first thing in `css` that it may not hold, or `null` when it may be used. */
export function forbiddenCss(css: string): CssConstruct | null {
  for (const [construct, pattern] of MARKUP) if (pattern.test(css)) return construct;
  const text = normalized(css);
  for (const [construct, pattern] of [...MARKUP, ...FORBIDDEN]) {
    if (pattern.test(text)) return construct;
  }
  // Browsers drop control characters and white space from an address.
  for (const [, address = ''] of text.matchAll(ADDRESS)) {
    // eslint-disable-next-line no-control-regex -- see above
    if (!mayLoad(address.replaceAll(/[\u0000-\u0020]/g, ''))) return 'url()';
  }
  return null;
}
