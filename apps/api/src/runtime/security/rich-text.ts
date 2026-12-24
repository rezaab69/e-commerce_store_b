// Rich text is sanitized on write (security §6.1; threat T4): what is stored holds only an
// allow-list of formatting elements, a few attributes and links to web, mail and telephone
// addresses or within the store. Scripts, event handlers, styles, embedded content, forms and
// identifiers (DOM clobbering) are dropped; the text of a dropped element stays. DOMPurify runs on
// jsdom, as the SVG sanitizer does. The storefront renders the stored HTML through one audited
// component (P3); the admin never renders it unsanitized.
import { RICH_TEXT_ATTRIBUTES, RICH_TEXT_LINKS, RICH_TEXT_TAGS } from '@sb/contracts/rich-text';
import createDOMPurify, { type DOMPurify } from 'dompurify';
import { JSDOM } from 'jsdom';

/** Turns merchant-written HTML into the allow-listed subset that may be stored. */
interface RichTextSanitizer {
  sanitize(html: string): string;
}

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
      // DOMPurify removes white space and control characters before it tests, so that
      // `jav&#x09;ascript:` does not slip through.
      ALLOWED_URI_REGEXP: RICH_TEXT_LINKS,
      // DOMPurify tests every attribute but these against ALLOWED_URI_REGEXP; spans are numbers.
      ADD_URI_SAFE_ATTR: ['colspan', 'rowspan'],
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      ALLOW_UNKNOWN_PROTOCOLS: false,
      SANITIZE_DOM: true,
    });
  }
}
