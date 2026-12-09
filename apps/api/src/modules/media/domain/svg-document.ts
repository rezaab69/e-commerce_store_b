// The text of an SVG file before it is sanitized (security §6.4). A file is an SVG document only
// when it starts with its `<svg>` element, after an optional byte-order mark, XML declaration and
// comments: an HTML page that contains an SVG is not one, whatever a probe that looks for `<svg`
// says. Document type declarations are refused outright, since they declare entities: no parser
// gets to expand them.

export type SvgDocumentVerdict = 'svg' | 'not_svg' | 'unsafe';

const DECLARATION = /<!(?:doctype|entity)/i;

/** XML's white space: space, tab, carriage return and line feed. */
const XML_SPACE = new Set([' ', '\t', '\r', '\n']);

/** What may follow `<svg` in its start tag. */
const AFTER_SVG_NAME = new Set([...XML_SPACE, '>', '/']);

/** Skips white space from `index`. */
function skipSpace(text: string, index: number): number {
  let at = index;
  while (XML_SPACE.has(text.charAt(at))) at += 1;
  return at;
}

/** Whether `text` is an SVG document that sanitizing may turn into a safe one. */
export function svgDocumentVerdict(text: string): SvgDocumentVerdict {
  if (DECLARATION.test(text)) return 'unsafe';
  let at = skipSpace(text, text.startsWith('﻿') ? 1 : 0);
  if (text.startsWith('<?xml', at)) {
    const end = text.indexOf('?>', at);
    if (end === -1) return 'not_svg';
    at = skipSpace(text, end + 2);
  }
  // Comments, scanned with indexOf: linear, whatever the file holds.
  while (text.startsWith('<!--', at)) {
    const end = text.indexOf('-->', at + 4);
    if (end === -1) return 'not_svg';
    at = skipSpace(text, end + 3);
  }
  return text.startsWith('<svg', at) && AFTER_SVG_NAME.has(text.charAt(at + 4)) ? 'svg' : 'not_svg';
}
