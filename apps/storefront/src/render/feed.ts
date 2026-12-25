// A blog's feed (CNT-003): its latest articles as RSS 2.0, at `/blogs/<blog>/feed.xml`, for readers and
// other sites. The text is the article's own, sanitized when it was written; readers are asked to
// come back no sooner than an hour.
import type { StorefrontArticleSummary, StorefrontBlog } from '@sb/theme-sdk';

import type { StoreProfile } from '../stores/host.ts';
import { xmlText } from './sitemaps.ts';

/** How many articles a feed holds. */
export const FEED_ARTICLES = 20;

/** The path of a blog's feed; a handle never holds a dot, so no article is ever at it. */
export function feedPath(blogHandle: string): string {
  return `/blogs/${encodeURIComponent(blogHandle)}/feed.xml`;
}

const FEED_ADDRESS = /^\/blogs\/([^/]+)\/feed\.xml$/u;

/** The handle of the blog whose feed is at `pathname`; `null` for any other address. */
export function feedAt(pathname: string): string | null {
  const handle = FEED_ADDRESS.exec(pathname)?.[1];
  if (handle === undefined) return null;
  try {
    return decodeURIComponent(handle);
  } catch {
    return null;
  }
}

export function articleAddress({ blog, handle }: StorefrontArticleSummary): string {
  return `/blogs/${encodeURIComponent(blog.handle)}/${encodeURIComponent(handle)}`;
}

export function rssFeed(
  { origin, store }: { readonly origin: string; readonly store: StoreProfile },
  blog: StorefrontBlog,
  articles: readonly StorefrontArticleSummary[],
): string {
  const self = `${origin}${feedPath(blog.handle)}`;
  const items = articles.map((article) => {
    const url = `${origin}${articleAddress(article)}`;
    const parts = [
      `<title>${xmlText(article.title)}</title>`,
      `<link>${xmlText(url)}</link>`,
      // The identifier stays when the address changes.
      `<guid isPermaLink="false">${xmlText(article.id)}</guid>`,
      `<pubDate>${new Date(article.publishedAt).toUTCString()}</pubDate>`,
      ...(article.authorName === null
        ? []
        : [`<dc:creator>${xmlText(article.authorName)}</dc:creator>`]),
      ...article.tags.map((tag) => `<category>${xmlText(tag)}</category>`),
      ...(article.excerpt === null
        ? []
        : [`<description>${xmlText(article.excerpt)}</description>`]),
    ];
    return `<item>${parts.join('')}</item>`;
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/">\n<channel>' +
    `<title>${xmlText(`${blog.title} – ${store.name}`)}</title>` +
    `<link>${xmlText(`${origin}/blogs/${encodeURIComponent(blog.handle)}`)}</link>` +
    `<description>${xmlText(blog.seo.description ?? blog.title)}</description>` +
    `<language>${xmlText(store.defaultLocale)}</language><ttl>60</ttl>` +
    `<atom:link href="${xmlText(self)}" rel="self" type="application/rss+xml"/>\n` +
    `${items.join('\n')}\n</channel>\n</rss>\n`
  );
}
