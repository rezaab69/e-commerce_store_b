// SVG sanitizing with DOMPurify on jsdom (security §6.4; threat T11). DOMPurify's SVG profile keeps
// the safe SVG and filter elements and attributes and drops scripts, event handlers, foreignObject,
// `use`, animation elements and `javascript:` URLs. On top of it, nothing may point outside the
// file: an `href` must name a fragment of the document, and CSS may not load anything (`url()` of
// anything but a fragment, `@import`). The HTML parser is used, as DOMPurify recommends, since its
// XML mode compares SVG's camelCase names case-sensitively against lower-case lists; the result is
// serialized as XML, a standalone SVG file.
import createDOMPurify, { type DOMPurify } from 'dompurify';
import { JSDOM, type JsdomWindow, type SanitizedNode } from 'jsdom';

import type { SvgSanitizer } from '../application/ports.ts';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** A node DOMPurify walks, as far as the hooks touch it. */
interface RemovableNode {
  readonly textContent: string | null;
  readonly parentNode: { removeChild(child: RemovableNode): unknown } | null;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

/** CSS that loads something: `url(…)` of anything but a fragment, or `@import`. */
const LOADS_SOMETHING = /url\s*\(\s*(?!['"]?\s*#)|@import/i;

const LINKS = new Set(['href', 'xlink:href']);

export class DomPurifySvgSanitizer implements SvgSanitizer {
  readonly #purify: DOMPurify;
  readonly #window: JsdomWindow;

  constructor() {
    this.#window = new JSDOM('').window;
    // Verified boundary: jsdom's window provides the DOM interfaces DOMPurify needs.
    this.#purify = createDOMPurify(
      this.#window as unknown as Parameters<typeof createDOMPurify>[0],
    );
    this.#purify.addHook('uponSanitizeAttribute', (_node, data) => {
      const name = data.attrName.toLowerCase();
      const unsafe =
        (LINKS.has(name) && !data.attrValue.trim().startsWith('#')) ||
        (name === 'style' && LOADS_SOMETHING.test(data.attrValue));
      // eslint-disable-next-line no-param-reassign -- DOMPurify's hooks drop an attribute this way
      if (unsafe) data.keepAttr = false;
    });
    this.#purify.addHook('uponSanitizeElement', (node, data) => {
      // Verified boundary: DOMPurify calls element hooks with the jsdom node it is walking.
      const element = node as unknown as RemovableNode;
      if (data.tagName === 'style' && LOADS_SOMETHING.test(element.textContent ?? '')) {
        element.parentNode?.removeChild(element);
      }
    });
  }

  sanitize(svg: string): string | null {
    // Verified boundary: with RETURN_DOM, DOMPurify returns the body element of its document.
    const body = this.#purify.sanitize(svg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      RETURN_DOM: true,
    }) as unknown as SanitizedNode;
    // Exactly one root, the svg element, and no text around it.
    const roots = Array.from(body.childNodes).filter(
      (node) => node.nodeType !== TEXT_NODE || (node.textContent ?? '').trim() !== '',
    );
    const [root] = roots;
    if (
      roots.length !== 1 ||
      root?.nodeType !== ELEMENT_NODE ||
      root.namespaceURI !== SVG_NAMESPACE ||
      root.localName !== 'svg'
    ) {
      return null;
    }
    return new this.#window.XMLSerializer().serializeToString(root);
  }
}
