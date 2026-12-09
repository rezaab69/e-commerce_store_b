// Rich text is sanitized on write (security §6.1; threat T4): what is stored holds only an
// allow-list of formatting elements, a few attributes and links to web, mail and telephone
// addresses or within the store. Scripts, event handlers, styles, embedded content, forms and
// identifiers (DOM clobbering) are dropped; the text of a dropped element stays. DOMPurify runs on
// jsdom, as the SVG sanitizer does. The storefront renders the stored HTML through one audited
// component (P3); the admin never renders it unsanitized.
import createDOMPurify, { type DOMPurify } from 'dompurify';
import { JSDOM } from 'jsdom';

/** Turns merchant-written HTML into the allow-listed subset that may be stored. */
interface RichTextSanitizer {
  sanitize(html: string): string;
}

/** The elements rich text may hold. */
export const RICH_TEXT_TAGS: readonly string[] = Object.freeze([
  'p',
  'br',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'sub',
  'sup',
  'code',
  'pre',
  'blockquote',
  'hr',
  'ul',
  'ol',
  'li',
  'a',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
]);

/** The attributes rich text may hold: a link's address and title, a table cell's span. */
export const RICH_TEXT_ATTRIBUTES: readonly string[] = Object.freeze([
  'href',
  'title',
  'colspan',
  'rowspan',
]);

/**
 * Link addresses: `https:`, `http:`, `mailto:` and `tel:`, or relative to the store (`/pages/…`,
 * `#…`, `?…`). DOMPurify removes white space and control characters before it tests, so
 * `jav&#x09;ascript:` does not slip through.
 */
const ALLOWED_LINKS = /^(?:(?:https?|mailto|tel):|[/#?])/i;

export class DomPurifyRichTextSanitizer implements RichTextSanitizer {
  readonly #purify: DOMPurify;

  constructor() {
    // Verified boundary: jsdom's window provides the DOM interfaces DOMPurify needs.
    this.#purify = createDOMPurify(
      new JSDOM('').window as unknown as Parameters<typeof createDOMPurify>[0],
    );
  }

  sanitize(html: string): string {
    return this.#purify.sanitize(html, {
      ALLOWED_TAGS: [...RICH_TEXT_TAGS],
      ALLOWED_ATTR: [...RICH_TEXT_ATTRIBUTES],
      ALLOWED_URI_REGEXP: ALLOWED_LINKS,
      // DOMPurify tests every attribute but these against ALLOWED_URI_REGEXP; spans are numbers.
      ADD_URI_SAFE_ATTR: ['colspan', 'rowspan'],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
      SANITIZE_DOM: true,
    });
  }
}
