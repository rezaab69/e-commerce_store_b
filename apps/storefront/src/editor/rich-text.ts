// Rich text on its way into the preview before the server has stored it (P5.3.3): only the
// elements, attributes and links that stored rich text may hold, built anew, so that nothing in
// what was typed or pasted ever runs. The parser makes an inert document: it loads and runs nothing.
import { RICH_TEXT_ATTRIBUTES, RICH_TEXT_LINKS, RICH_TEXT_TAGS } from '@sb/contracts/rich-text';

/** Elements whose text is no text to read. */
const DROPPED = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'svg', 'math']);

function copyAttributes(from: Element, to: HTMLElement): void {
  for (const name of RICH_TEXT_ATTRIBUTES) {
    const value = from.getAttribute(name);
    if (value === null) continue;
    // Browsers ignore white space and control characters in an address: so does the test.
    // eslint-disable-next-line no-control-regex -- these are the characters to ignore
    if (name === 'href' && !RICH_TEXT_LINKS.test(value.replace(/[\u0000-\u0020\u00a0]/g, ''))) {
      continue;
    }
    to.setAttribute(name, value);
  }
}

function copyChildren(from: Node, to: Node, document: Document): void {
  for (const node of from.childNodes) {
    if (node.nodeType === 3) {
      to.appendChild(document.createTextNode(node.nodeValue ?? ''));
    } else if (node.nodeType === 1) {
      const element = node as Element;
      const tag = element.localName;
      if (DROPPED.has(tag)) continue;
      if (!RICH_TEXT_TAGS.includes(tag)) {
        // The text of an element that may not stay does, as when the API sanitizes.
        copyChildren(element, to, document);
        continue;
      }
      const copy = document.createElement(tag);
      copyAttributes(element, copy);
      copyChildren(element, copy, document);
      to.appendChild(copy);
    }
  }
}

/** The formatting and text of `html`, as nodes of `document`. */
export function richTextNodes(html: string, document: Document): DocumentFragment {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const fragment = document.createDocumentFragment();
  copyChildren(parsed.body, fragment, document);
  return fragment;
}
