import { describe, expect, it } from 'vitest';

import { parseArticle, parseInline, plainText } from './markdown.ts';

describe('the Markdown of the help center', () => {
  it('knows bold, code and links, and takes everything else as text', () => {
    expect(parseInline('Open **Orders**, see `a` or [refunds](refunds). <b>x</b>')).toEqual([
      { kind: 'text', text: 'Open ' },
      { kind: 'strong', text: 'Orders' },
      { kind: 'text', text: ', see ' },
      { kind: 'code', text: 'a' },
      { kind: 'text', text: ' or ' },
      { kind: 'link', text: 'refunds', href: 'refunds' },
      { kind: 'text', text: '. <b>x</b>' },
    ]);
  });

  it('is a title, a summary, paragraphs and lists', () => {
    const article = parseArticle('# T\n\nS.\n\nOne\ntwo.\n\n1. a\n2. **b**\n\n- c\n');
    expect(article).toEqual({
      title: 'T',
      summary: 'S.',
      blocks: [
        { kind: 'paragraph', content: [{ kind: 'text', text: 'One two.' }] },
        {
          kind: 'list',
          ordered: true,
          items: [[{ kind: 'text', text: 'a' }], [{ kind: 'strong', text: 'b' }]],
        },
        { kind: 'list', ordered: false, items: [[{ kind: 'text', text: 'c' }]] },
      ],
    });
    expect(plainText(article)).toBe('T S. One two. a b c');
  });

  it('refuses a text without a title', () => {
    expect(() => parseArticle('No title\n\nHere.')).toThrow(/title/);
    expect(() => parseArticle('# Only a title')).toThrow(/title/);
  });
});
