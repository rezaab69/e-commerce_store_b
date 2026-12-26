// Pages, blogs, articles and redirects as shoppers' storefronts read them (P5-WP6), in the open unit
// of the store: only what is published by now.
import type { Clock, Uuid } from '@sb/core';

import type { ArticleRecord, BlogRecord, PageRecord } from './pages.ts';

/** A resource by its identifier, or by its handle, case aside. */
export type ContentReference = { readonly id: Uuid } | { readonly handle: string };

export interface ShownArticle {
  readonly article: ArticleRecord & { readonly publishedAt: Date };
  readonly blog: BlogRecord;
}

export interface ShownArticlesQuery {
  readonly blogId: Uuid;
  /** Case aside; `null` for every article. */
  readonly tag: string | null;
  readonly after: { readonly publishedAt: Date; readonly id: Uuid } | null;
  readonly limit: number;
}

export interface ContentEntry {
  readonly handle: string;
  readonly updatedAt: Date;
}

export type ContentResource = 'pages' | 'blogs' | 'articles';

export interface ShownContentRepository {
  page(reference: ContentReference, now: Date): Promise<PageRecord | null>;
  pages(ids: readonly Uuid[], now: Date): Promise<readonly PageRecord[]>;
  blog(reference: ContentReference): Promise<BlogRecord | null>;
  /** By title. */
  blogs(): Promise<readonly BlogRecord[]>;
  /** Newest first. */
  articles(query: ShownArticlesQuery, now: Date): Promise<readonly ShownArticle['article'][]>;
  article(
    blogId: Uuid,
    reference: ContentReference,
    now: Date,
  ): Promise<ShownArticle['article'] | null>;
  counts(now: Date): Promise<Readonly<Record<ContentResource, number>>>;
  entries(
    resource: ContentResource,
    page: { readonly offset: number; readonly limit: number },
    now: Date,
  ): Promise<readonly ContentEntry[]>;
}

export class ShownContent {
  readonly #clock: Clock;
  readonly #content: () => ShownContentRepository;

  constructor(clock: Clock, content: () => ShownContentRepository) {
    this.#clock = clock;
    this.#content = content;
  }

  page(reference: ContentReference): Promise<PageRecord | null> {
    return this.#content().page(reference, this.#clock.now());
  }

  async pages(ids: readonly Uuid[]): Promise<readonly PageRecord[]> {
    return ids.length === 0 ? [] : this.#content().pages(ids, this.#clock.now());
  }

  blog(reference: ContentReference): Promise<BlogRecord | null> {
    return this.#content().blog(reference);
  }

  blogs(): Promise<readonly BlogRecord[]> {
    return this.#content().blogs();
  }

  /** The articles of a blog; `null` for a blog the store does not have. */
  async articles(
    reference: ContentReference,
    query: Omit<ShownArticlesQuery, 'blogId'>,
  ): Promise<{ readonly blog: BlogRecord; readonly articles: readonly ShownArticle[] } | null> {
    const blog = await this.blog(reference);
    if (blog === null) return null;
    const articles = await this.#content().articles(
      { ...query, blogId: blog.id },
      this.#clock.now(),
    );
    return { blog, articles: articles.map((article) => ({ article, blog })) };
  }

  async article(
    blogReference: ContentReference,
    reference: ContentReference,
  ): Promise<ShownArticle | null> {
    const blog = await this.blog(blogReference);
    if (blog === null) return null;
    const article = await this.#content().article(blog.id, reference, this.#clock.now());
    return article === null ? null : { article, blog };
  }

  counts(): Promise<Readonly<Record<ContentResource, number>>> {
    return this.#content().counts(this.#clock.now());
  }

  /** A page of a sitemap; an article's handle is its blog's and its own. */
  entries(
    resource: ContentResource,
    page: { readonly offset: number; readonly limit: number },
  ): Promise<readonly ContentEntry[]> {
    return this.#content().entries(resource, page, this.#clock.now());
  }
}
