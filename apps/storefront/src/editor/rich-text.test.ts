// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { richTextNodes } from './rich-text.ts';

function shown(html: string): string {
  const box = document.createElement('div');
  box.append(richTextNodes(html, document));
  return box.innerHTML;
}

describe('rich text in the preview (threat T4)', () => {
  it('keeps formatting and links, as the API does', () => {
    const html =
      '<h2>Lamps</h2><p>Made <strong>by <em>hand</em></strong>.<br><a href="/pages/about" title="Us">More</a></p>' +
      '<ul><li>One</li></ul>';
    expect(shown(html)).toBe(html);
  });

  it.each([
    ['<p onclick="x()" style="color:red" id="a" class="b">Hi</p>', '<p>Hi</p>'],
    ['<script>x()</script><p>a<style>p{}</style></p>', '<p>a</p>'],
    ['<img src="x" onerror="x()"><p>a</p>', '<p>a</p>'],
    ['<svg><a href="/x">y</a></svg><iframe src="/x"></iframe>', ''],
    ['<div><span>Kept</span> text</div>', 'Kept text'],
    ['<a href="javascript:x()">a</a>', '<a>a</a>'],
    ['<a href="jav&#x09;ascript:x()">a</a>', '<a>a</a>'],
    ['<a href=" &#1;data:text/html,x">a</a>', '<a>a</a>'],
    ['<a href="https://example.com" target="_blank">a</a>', '<a href="https://example.com">a</a>'],
    ['<!-- c --><b>x', '<b>x</b>'],
  ])('reduces %s', (html, expected) => {
    expect(shown(html)).toBe(expected);
  });
});
