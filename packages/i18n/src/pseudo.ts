// Pseudo-localization (NFR-I18N-01): catalogs generated from the source catalog, to see without
// translations whether text is externalized, survives 40% longer translations (UX §10) and lays
// out right-to-left. The regions XA and XB are reserved for exactly this purpose.
import {
  createLiteralElement,
  isLiteralElement,
  isPluralElement,
  isSelectElement,
  isTagElement,
  type MessageFormatElement,
  parse,
} from '@formatjs/icu-messageformat-parser';
import { printAST } from '@formatjs/icu-messageformat-parser/printer.js';

/**
 * - `en-XA`: accented letters, brackets around each message and 40% more length, left to right.
 * - `ar-XB`: every word written right to left, in a right-to-left locale.
 */
export const PSEUDO_LOCALES = ['en-XA', 'ar-XB'] as const;

export type PseudoLocale = (typeof PSEUDO_LOCALES)[number];

export function isPseudoLocale(locale: string): locale is PseudoLocale {
  return (PSEUDO_LOCALES as readonly string[]).includes(locale);
}

/** A catalog: nested objects whose leaves are ICU messages. */
export interface MessageTree {
  readonly [key: string]: string | MessageTree;
}

/** The catalog with every message pseudo-localized; keys, structure and arguments are kept. */
export function pseudoLocalize<const M extends MessageTree>(messages: M, locale: PseudoLocale): M {
  const result: Record<string, string | MessageTree> = {};
  for (const [key, value] of Object.entries(messages)) {
    result[key] =
      typeof value === 'string'
        ? pseudoLocalizeMessage(value, locale)
        : pseudoLocalize(value, locale);
  }
  // Verified boundary: the same keys as `messages`, each leaf still a message string.
  return result as M;
}

/**
 * One ICU message pseudo-localized. Only literal text changes: arguments, plural and select
 * cases, and tags keep working.
 *
 * @throws {SyntaxError} when `message` is not a valid ICU message.
 */
export function pseudoLocalizeMessage(message: string, locale: PseudoLocale): string {
  const elements = parse(message);
  if (locale === 'ar-XB') return print(mapText(elements, toRightToLeftWords));
  const padding = '~'.repeat(Math.ceil(textLength(elements) * 0.4));
  return print([
    createLiteralElement('['),
    ...mapText(elements, accent),
    createLiteralElement(`${padding}]`),
  ]);
}

function print(elements: MessageFormatElement[]): string {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- the parser's and the printer's declaration files each declare the same TYPE enum; these elements come from the parser
  return printAST(elements);
}

function mapText(
  elements: readonly MessageFormatElement[],
  text: (value: string) => string,
): MessageFormatElement[] {
  return elements.map((element) => {
    if (isLiteralElement(element)) return { ...element, value: text(element.value) };
    if (isTagElement(element)) return { ...element, children: mapText(element.children, text) };
    if (isPluralElement(element) || isSelectElement(element)) {
      const options = Object.fromEntries(
        Object.entries(element.options).map(([key, option]) => [
          key,
          { ...option, value: mapText(option.value, text) },
        ]),
      );
      return { ...element, options };
    }
    return element;
  });
}

/** The length of the longest text the message can produce, without its arguments. */
function textLength(elements: readonly MessageFormatElement[]): number {
  let length = 0;
  for (const element of elements) {
    if (isLiteralElement(element)) length += element.value.length;
    else if (isTagElement(element)) length += textLength(element.children);
    else if (isPluralElement(element) || isSelectElement(element)) {
      length += Math.max(0, ...Object.values(element.options).map((o) => textLength(o.value)));
    }
  }
  return length;
}

const PLAIN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ACCENTED = 'áƀçðéƒĝĥîĵķļɱñöþǫŕšţûṽŵẋýžÁƁÇÐÉƑĜĤÎĴĶĻṀÑÖÞǪŔŠŢÛṼŴẊÝŽ';
// Each accented letter is one code point, so the two strings pair up by position.
const ACCENTS: ReadonlyMap<string, string> = new Map(
  Array.from(ACCENTED, (accented, index) => [PLAIN.charAt(index), accented]),
);

function accent(value: string): string {
  return Array.from(value, (character) => ACCENTS.get(character) ?? character).join('');
}

const RIGHT_TO_LEFT_OVERRIDE = '‮';
const POP_DIRECTIONAL_FORMATTING = '‬';

function toRightToLeftWords(value: string): string {
  return value.replace(
    /\S+/gu,
    (word) => `${RIGHT_TO_LEFT_OVERRIDE}${word}${POP_DIRECTIONAL_FORMATTING}`,
  );
}
