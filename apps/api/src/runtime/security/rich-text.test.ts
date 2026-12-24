import { RICH_TEXT_ATTRIBUTES, RICH_TEXT_TAGS } from '@sb/contracts/rich-text';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import { DomPurifyRichTextSanitizer } from './rich-text.ts';
import { XSS_MARKERS, XSS_PAYLOADS } from './xss-corpus.ts';

const sanitizer = new DomPurifyRichTextSanitizer();

/** Every element and attribute of `html` as a browser parses it. */
function parsed(html: string): { tag: string; attributes: string[]; href: string | null }[] {
  const { document } = new JSDOM(`<body>${html}</body>`).window;
  return Array.from(document.body.querySelectorAll('*')).map((element) => ({
    tag: element.localName,
    attributes: element.getAttributeNames(),
    href: element.getAttribute('href'),
  }));
}

describe('rich text (security §6.1)', () => {
  it('keeps the allowed formatting, links and tables', () => {
    const html =
      '<h2>Care</h2><p>Wash <strong>cold</strong>, <em>dry</em> flat.<br>Iron <u>low</u>.</p>' +
      '<ul><li>Linen</li><li><a href="https://shop.example/care" title="More">care</a></li></ul>' +
      '<ol><li><a href="/pages/sizes">Sizes</a> · <a href="mailto:help@shop.example">mail</a></li></ol>' +
      '<blockquote>Soft.</blockquote><table><tbody><tr><th colspan="2">Size</th></tr></tbody></table>';

    expect(sanitizer.sanitize(html)).toBe(html);
  });

  it('drops what is not allowed but keeps its text', () => {
    expect(
      sanitizer.sanitize('<div class="x"><font color="red">Red</font> <h1>Big</h1></div>'),
    ).toBe('Red Big');
  });

  it.each(XSS_PAYLOADS)('defuses %s', (payload) => {
    const clean = sanitizer.sanitize(payload);
    const lower = clean.toLowerCase();

    for (const marker of XSS_MARKERS) expect(lower).not.toContain(marker);
    // What a browser parses from the result has only allowed elements, attributes and links.
    for (const element of parsed(clean)) {
      expect(RICH_TEXT_TAGS).toContain(element.tag);
      for (const attribute of element.attributes) expect(RICH_TEXT_ATTRIBUTES).toContain(attribute);
      if (element.href !== null) expect(element.href).toMatch(/^(https?:|mailto:|tel:|\/|#|\?)/i);
    }
    // Sanitizing again changes nothing: no markup comes back to life when parsed a second time.
    expect(sanitizer.sanitize(clean)).toBe(clean);
  });

  it('keeps plain text, escaped', () => {
    expect(sanitizer.sanitize('Fish & chips < 5 €')).toBe('Fish &amp; chips &lt; 5 €');
    expect(sanitizer.sanitize('')).toBe('');
  });
});
