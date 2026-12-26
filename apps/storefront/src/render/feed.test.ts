import { SAMPLE } from '@sb/theme-sdk/runtime';
import { describe, expect, it } from 'vitest';

import { articleAddress, feedAt, feedPath, rssFeed } from './feed.ts';
import { ORIGIN, STORE } from './seo-fixtures.ts';

describe('a blog’s feed (CNT-003)', () => {
  it('has an address no article can be at', () => {
    expect(feedPath('nachrichten-übersicht')).toBe('/blogs/nachrichten-%C3%BCbersicht/feed.xml');
    expect(feedAt(feedPath('nachrichten-übersicht'))).toBe('nachrichten-übersicht');
    for (const path of [
      '/blogs/feed.xml',
      '/blogs/a/b/feed.xml',
      '/blogs/a/feed.xml/x',
      '/blogs/%/feed.xml',
    ]) {
      expect(feedAt(path), path).toBeNull();
    }
  });

  it('lists the articles as RSS, with their text escaped', () => {
    const [first, second] = SAMPLE.articles;
    if (first === undefined || second === undefined) throw new Error('Two sample articles');
    const feed = rssFeed({ origin: ORIGIN, store: STORE }, SAMPLE.blog, [
      { ...first, title: 'Tea & <script>', authorName: null, excerpt: null },
      second,
    ]);
    expect(feed).toContain('<title>Journal – Lamp Works</title>');
    expect(feed).toContain('<language>en-GB</language>');
    expect(feed).toContain(
      `<atom:link href="${ORIGIN}/blogs/journal/feed.xml" rel="self" type="application/rss+xml"/>`,
    );
    expect(feed).toContain('<title>Tea &amp; &lt;script&gt;</title>');
    expect(feed).toContain(`<link>${ORIGIN}${articleAddress(second)}</link>`);
    expect(feed).toContain(`<guid isPermaLink="false">${second.id}</guid>`);
    expect(feed).toContain('<pubDate>Fri, 27 Nov 2026 09:00:00 GMT</pubDate>');
    expect(feed).toContain('<dc:creator>Ada Lovelace</dc:creator><category>Workshop</category>');
    expect(feed.match(/<item>/g)).toHaveLength(2);
  });
});
