// The part of jsdom the SVG sanitizer uses. jsdom ships no types, and `@types/jsdom` would bring
// the browser's DOM types into the whole API.
declare module 'jsdom' {
  /** The node interface the sanitizer reads of DOMPurify's result. */
  export interface SanitizedNode {
    readonly nodeType: number;
    readonly textContent: string | null;
    readonly namespaceURI?: string | null;
    readonly localName?: string;
    readonly childNodes: ArrayLike<SanitizedNode>;
  }

  export interface JsdomWindow {
    readonly XMLSerializer: new () => { serializeToString(node: SanitizedNode): string };
  }

  export class JSDOM {
    constructor(html: string);
    readonly window: JsdomWindow;
  }
}
