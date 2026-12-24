// What rich text may hold (security §6.1; threat T4), in one list for the API, which sanitizes
// what it stores with it, and the editor's preview, which shows text before it is stored.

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
 * Link addresses, once white space and control characters are out of them: `https:`, `http:`,
 * `mailto:` and `tel:`, or relative to the store (`/pages/…`, `#…`, `?…`).
 */
export const RICH_TEXT_LINKS = /^(?:(?:https?|mailto|tel):|[/#?])/i;
