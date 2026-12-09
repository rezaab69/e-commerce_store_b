// The part of jsdom the sanitizers (rich text, SVG) and their tests use. jsdom ships no types, and
// `@types/jsdom` would bring the browser's DOM types into the whole API.
declare module 'jsdom' {
  /** The node interface the SVG sanitizer reads of DOMPurify's result. */
  export interface SanitizedNode {
    readonly nodeType: number;
    readonly textContent: string | null;
    readonly namespaceURI?: string | null;
    readonly localName?: string;
    readonly childNodes: ArrayLike<SanitizedNode>;
  }

  /** An element as the tests read it. */
  export interface ParsedElement {
    readonly localName: string;
    getAttributeNames(): string[];
    getAttribute(name: string): string | null;
  }

  export interface JsdomWindow {
    readonly XMLSerializer: new () => { serializeToString(node: SanitizedNode): string };
    readonly document: {
      readonly body: { querySelectorAll(selectors: string): ArrayLike<ParsedElement> };
    };
  }

  export class JSDOM {
    constructor(html: string);
    readonly window: JsdomWindow;
  }
}
