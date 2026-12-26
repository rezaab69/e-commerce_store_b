// The use cases of pages, blogs and articles (CNT-002, CNT-003; API design §10.2), in the store's unit
// of work, which the tenant interceptor opened after checking `content:read` or `content:write`.
// Text is sanitized before it is stored. Every change records its event, which drops what the
// storefront keeps of it, and a new handle leaves a redirect at the old address (CNT-004).
import {
  type AppError,
  appError,
  type Clock,
  type IdGenerator,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { nextPublishedAt, type PublishingChange, uniqueTags } from '../domain/documents.ts';
import type { RedirectPair } from '../domain/redirects.ts';
import {
  type DocumentChange,
  type DocumentDeletion,
  type DocumentRecord,
  type DocumentRepository,
  Documents,
} from './documents.ts';

export interface PageState {
  readonly title: string;
  readonly handle: string;
  readonly bodyHtml: string;
  readonly templateSuffix: string | null;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
  readonly publishedAt: Date | null;
}

export type BlogState = Omit<PageState, 'bodyHtml' | 'publishedAt'>;

export interface ArticleState extends PageState {
  readonly blogId: Uuid;
  readonly authorName: string | null;
  readonly excerpt: string | null;
  readonly tags: readonly string[];
  readonly imageMediaId: Uuid | null;
}

export type PageRecord = DocumentRecord<PageState>;
export type BlogRecord = DocumentRecord<BlogState>;
export type ArticleRecord = DocumentRecord<ArticleState>;

export interface PageListQuery {
  /** Rows to fetch: the page and one more. */
  readonly limit: number;
  readonly sort: { readonly field: 'updatedAt' | 'title'; readonly direction: 'asc' | 'desc' };
  readonly after: { readonly value: string | Date; readonly id: Uuid } | null;
  readonly search: string | null;
  readonly ids?: readonly Uuid[] | undefined;
}

export interface ArticleListQuery {
  readonly blogId: Uuid;
  readonly limit: number;
  readonly after: { readonly updatedAt: Date; readonly id: Uuid } | null;
  readonly search: string | null;
}

export interface PageRepository extends DocumentRepository<PageState> {
  list(query: PageListQuery): Promise<readonly PageRecord[]>;
}

export interface BlogRepository extends DocumentRepository<BlogState> {
  /** By title. */
  list(): Promise<readonly BlogRecord[]>;
  /** Serializes the store's creations of blogs until the unit ends, for the count. */
  lockCreation(): Promise<void>;
  articlesCounts(): Promise<ReadonlyMap<Uuid, number>>;
}

export interface ArticleRepository extends DocumentRepository<ArticleState> {
  /** The last changed first. */
  list(query: ArticleListQuery): Promise<readonly ArticleRecord[]>;
  /** The handles of a blog's articles that have a time of publication. */
  publishedHandles(blogId: Uuid): Promise<readonly string[]>;
  /** How many articles show the media file. */
  mediaUses(mediaId: Uuid): Promise<number>;
  /** Takes it from them; those that had it. */
  releaseMedia(mediaId: Uuid, now: Date): Promise<readonly ArticleRecord[]>;
}

export interface ContentEvents {
  page(kind: 'created' | 'updated' | 'deleted', page: PageRecord, now: Date): Promise<void>;
  blog(blog: BlogRecord, now: Date): Promise<void>;
  article(article: ArticleRecord, now: Date): Promise<void>;
}

export interface PageDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly pages: () => PageRepository;
  readonly blogs: () => BlogRepository;
  readonly articles: () => ArticleRepository;
  readonly richText: { sanitize(html: string): string };
  /** Whether it is a ready image of the library, then locked against deletion. */
  readonly usableImage: (id: Uuid) => Promise<boolean>;
  readonly moved: (moves: readonly RedirectPair[]) => Promise<void>;
  readonly events: ContentEvents;
}

/** What a request sets; omitted fields stay, and `null` or empty text clears one. */
export interface PageChanges extends PublishingChange {
  readonly title?: string;
  readonly handle?: string;
  readonly bodyHtml?: string;
  readonly templateSuffix?: string | null;
  readonly seoTitle?: string | null;
  readonly seoDescription?: string | null;
}

export type BlogChanges = Omit<PageChanges, 'bodyHtml' | 'published' | 'publishedAt'>;

export interface ArticleChanges extends PageChanges {
  readonly authorName?: string | null;
  readonly excerpt?: string | null;
  readonly tags?: readonly string[];
  readonly imageMediaId?: Uuid | null;
}

/** As the contracts' `BLOGS_MAX`, which a test compares. */
export const BLOGS_MAX = 20;

const EMPTY_BLOG = { templateSuffix: null, seoTitle: null, seoDescription: null };
const EMPTY_PAGE = { ...EMPTY_BLOG, bodyHtml: '', publishedAt: null };

function given(change: string | null | undefined, current: string | null): string | null {
  if (change === undefined) return current;
  return change === '' ? null : change;
}

function nextBlog<S extends BlogState>(current: S, changes: BlogChanges): S {
  return {
    ...current,
    title: changes.title ?? current.title,
    handle: changes.handle ?? current.handle,
    templateSuffix: given(changes.templateSuffix, current.templateSuffix),
    seoTitle: given(changes.seoTitle, current.seoTitle),
    seoDescription: given(changes.seoDescription, current.seoDescription),
  };
}

export class PageUseCases {
  readonly #deps: PageDependencies;
  readonly #pages: Documents<PageState>;
  readonly #blogs: Documents<BlogState>;
  readonly #articles: Documents<ArticleState>;

  constructor(deps: PageDependencies) {
    this.#deps = deps;
    const { clock, ids } = deps;
    this.#pages = new Documents<PageState>({
      clock,
      ids,
      name: 'Page',
      fallbackHandle: 'page',
      repository: deps.pages,
      onChange: async (before, after, now) => {
        const page = after ?? before;
        if (page === null) return;
        const kind = before === null ? 'created' : after === null ? 'deleted' : 'updated';
        await deps.events.page(kind, page, now);
        if (before === null || after === null || before.publishedAt === null) return;
        await this.#moved(before.handle, after.handle, (handle) => `/pages/${handle}`);
      },
    });
    this.#blogs = new Documents<BlogState>({
      clock,
      ids,
      name: 'Blog',
      fallbackHandle: 'blog',
      repository: deps.blogs,
      onChange: async (before, after, now) => {
        const blog = after ?? before;
        if (blog === null) return;
        await deps.events.blog(blog, now);
        if (before === null || after === null || before.handle === after.handle) return;
        const handles = await deps.articles().publishedHandles(after.id);
        await deps.moved(
          ['', ...handles.map((handle) => `/${handle}`)].map((rest) => ({
            from: `/blogs/${before.handle}${rest}`,
            to: `/blogs/${after.handle}${rest}`,
          })),
        );
      },
    });
    this.#articles = new Documents<ArticleState>({
      clock,
      ids,
      name: 'Article',
      fallbackHandle: 'article',
      repository: deps.articles,
      onChange: async (before, after, now) => {
        const article = after ?? before;
        if (article === null) return;
        await deps.events.article(article, now);
        if (before === null || after === null || before.publishedAt === null) return;
        const blog = await deps.blogs().find(article.blogId);
        if (blog === null) return;
        await this.#moved(
          before.handle,
          after.handle,
          (handle) => `/blogs/${blog.handle}/${handle}`,
        );
      },
    });
  }

  async #moved(before: string, after: string, path: (handle: string) => string): Promise<void> {
    if (before === after) return;
    await this.#deps.moved([{ from: path(before), to: path(after) }]);
  }

  #nextPage<S extends PageState>(current: S, changes: PageChanges): S {
    return {
      ...nextBlog(current, changes),
      bodyHtml:
        changes.bodyHtml === undefined
          ? current.bodyHtml
          : this.#deps.richText.sanitize(changes.bodyHtml),
      publishedAt: nextPublishedAt(current.publishedAt, changes, this.#deps.clock.now()),
    };
  }

  async #nextArticle(
    current: ArticleState,
    changes: ArticleChanges,
  ): Promise<Result<ArticleState, AppError>> {
    const imageMediaId =
      changes.imageMediaId === undefined ? current.imageMediaId : changes.imageMediaId;
    if (
      imageMediaId !== null &&
      imageMediaId !== current.imageMediaId &&
      !(await this.#deps.usableImage(imageMediaId))
    ) {
      return {
        ok: false,
        error: validationError([
          { path: 'imageId', code: 'invalid', message: 'Not a ready image of the media library.' },
        ]),
      };
    }
    return ok({
      ...this.#nextPage(current, changes),
      authorName: given(changes.authorName, current.authorName),
      excerpt: given(changes.excerpt, current.excerpt),
      tags: changes.tags === undefined ? current.tags : uniqueTags(changes.tags),
      imageMediaId,
    });
  }

  listPages(query: PageListQuery): Promise<readonly PageRecord[]> {
    return this.#deps.pages().list(query);
  }

  getPage(id: Uuid): Promise<Result<PageRecord, AppError>> {
    return this.#pages.get(id);
  }

  createPage(
    changes: PageChanges & { readonly title: string },
  ): Promise<Result<PageRecord, AppError>> {
    const state = this.#nextPage({ ...EMPTY_PAGE, title: changes.title, handle: '' }, changes);
    return this.#pages.create(state, changes.handle);
  }

  updatePage(
    id: Uuid,
    expectedVersion: number,
    changes: PageChanges,
  ): Promise<Result<DocumentChange<PageState>, AppError>> {
    return this.#pages.update(id, expectedVersion, (current) =>
      Promise.resolve(ok(this.#nextPage(current, changes))),
    );
  }

  deletePage(
    id: Uuid,
    expectedVersion: number,
  ): Promise<Result<DocumentDeletion<PageState>, AppError>> {
    return this.#pages.delete(id, expectedVersion);
  }

  /** Every blog with how many articles it has. */
  async listBlogs(): Promise<readonly { readonly blog: BlogRecord; readonly articles: number }[]> {
    const repository = this.#deps.blogs();
    const blogs = await repository.list();
    const counts = await repository.articlesCounts();
    return blogs.map((blog) => ({ blog, articles: counts.get(blog.id) ?? 0 }));
  }

  getBlog(id: Uuid): Promise<Result<BlogRecord, AppError>> {
    return this.#blogs.get(id);
  }

  async articlesOf(blogId: Uuid): Promise<number> {
    return (await this.#deps.blogs().articlesCounts()).get(blogId) ?? 0;
  }

  async createBlog(
    changes: BlogChanges & { readonly title: string },
  ): Promise<Result<BlogRecord, AppError>> {
    const repository = this.#deps.blogs();
    await repository.lockCreation();
    if ((await repository.list()).length >= BLOGS_MAX) {
      return {
        ok: false,
        error: appError(
          'conflict',
          `A store has at most ${String(BLOGS_MAX)} blogs. Delete one first.`,
        ),
      };
    }
    const state = nextBlog({ ...EMPTY_BLOG, title: changes.title, handle: '' }, changes);
    return this.#blogs.create(state, changes.handle);
  }

  updateBlog(
    id: Uuid,
    expectedVersion: number,
    changes: BlogChanges,
  ): Promise<Result<DocumentChange<BlogState>, AppError>> {
    return this.#blogs.update(id, expectedVersion, (current) =>
      Promise.resolve(ok(nextBlog(current, changes))),
    );
  }

  deleteBlog(
    id: Uuid,
    expectedVersion: number,
  ): Promise<Result<DocumentDeletion<BlogState>, AppError>> {
    return this.#blogs.delete(id, expectedVersion);
  }

  async listArticles(query: ArticleListQuery): Promise<Result<readonly ArticleRecord[], AppError>> {
    const blog = await this.#blogs.get(query.blogId);
    return blog.ok ? ok(await this.#deps.articles().list(query)) : blog;
  }

  /** An article of the blog; one of another blog is not found there. */
  async getArticle(blogId: Uuid, id: Uuid): Promise<Result<ArticleRecord, AppError>> {
    const article = await this.#articles.get(id);
    if (!article.ok || article.value.blogId === blogId) return article;
    return { ok: false, error: notFoundError('Article') };
  }

  async createArticle(
    blogId: Uuid,
    changes: ArticleChanges & { readonly title: string },
  ): Promise<Result<ArticleRecord, AppError>> {
    const blog = await this.#blogs.get(blogId);
    if (!blog.ok) return blog;
    const state = await this.#nextArticle(
      {
        ...EMPTY_PAGE,
        title: changes.title,
        handle: '',
        blogId,
        authorName: null,
        excerpt: null,
        tags: [],
        imageMediaId: null,
      },
      changes,
    );
    return state.ok ? this.#articles.create(state.value, changes.handle) : state;
  }

  async updateArticle(
    blogId: Uuid,
    id: Uuid,
    expectedVersion: number,
    changes: ArticleChanges,
  ): Promise<Result<DocumentChange<ArticleState>, AppError>> {
    const article = await this.getArticle(blogId, id);
    if (!article.ok) return article;
    return this.#articles.update(id, expectedVersion, (current) =>
      this.#nextArticle(current, changes),
    );
  }

  async deleteArticle(
    blogId: Uuid,
    id: Uuid,
    expectedVersion: number,
  ): Promise<Result<DocumentDeletion<ArticleState>, AppError>> {
    const article = await this.getArticle(blogId, id);
    return article.ok ? this.#articles.delete(id, expectedVersion) : article;
  }

  /** How articles use media (MED-003), registered with the media module. */
  mediaUses(mediaId: Uuid): Promise<number> {
    return this.#deps.articles().mediaUses(mediaId);
  }

  async releaseMedia(mediaId: Uuid): Promise<void> {
    const now = this.#deps.clock.now();
    for (const article of await this.#deps.articles().releaseMedia(mediaId, now)) {
      await this.#deps.events.article(article, now);
    }
  }
}
