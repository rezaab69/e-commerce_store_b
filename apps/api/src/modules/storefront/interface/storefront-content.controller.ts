// The store's pages, blogs, articles and redirects in the Storefront API (P5-WP6; API design §10.3), as
// the content module shows them to shoppers. Each read opens its own unit of work of the store. An
// article may be published at a time to come, which no event announces, so lists of articles are
// fresh for a moment only.
import { Controller, Inject } from '@nestjs/common';
import {
  type CacheTag,
  cacheTags,
  getStorefrontArticle,
  getStorefrontBlog,
  getStorefrontPage,
  listStorefrontArticles,
  listStorefrontBlogs,
  listStorefrontPages,
  resolveStorefrontRedirect,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { type Cacheable, cacheable } from '../../../runtime/http/cacheable.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import {
  RedirectUseCases,
  type ShownArticle,
  type ShownBlog,
  ShownContent,
} from '../../content/index.ts';
import { StorefrontReads } from '../application/storefront-reads.ts';
import { imagesBody } from './storefront-bodies.ts';
import { referenceOf, uuidsOf } from './storefront-queries.ts';

type Answer<T extends Parameters<typeof Endpoint>[0]> = Promise<Cacheable<RouteReplyBody<T, 200>>>;
type BlogBody = RouteReplyBody<typeof getStorefrontBlog, 200>;
type ArticleSummaryBody = RouteReplyBody<typeof listStorefrontArticles, 200>['data'][number];
type Images = Awaited<ReturnType<StorefrontReads['images']>>;

const ARTICLE_POSITION = z.tuple([z.iso.datetime(), z.uuid()]);

function found<T>(value: T | null, what: string): T {
  if (value === null) throw new AppErrorException(notFoundError(what));
  return value;
}

function blogBody(blog: ShownBlog): BlogBody {
  return {
    id: encodeTypeId(ID_PREFIXES.blog, blog.id),
    handle: blog.handle,
    title: blog.title,
    seo: { title: blog.seoTitle, description: blog.seoDescription },
    templateSuffix: blog.templateSuffix,
    updatedAt: blog.updatedAt.toISOString(),
  };
}

function articleSummaryBody({ article, blog }: ShownArticle, images: Images): ArticleSummaryBody {
  const image = images.filter(({ id }) => id === article.imageMediaId);
  return {
    id: encodeTypeId(ID_PREFIXES.article, article.id),
    handle: article.handle,
    blog: {
      id: encodeTypeId(ID_PREFIXES.blog, blog.id),
      handle: blog.handle,
      title: blog.title,
    },
    title: article.title,
    excerpt: article.excerpt,
    authorName: article.authorName,
    tags: [...article.tags],
    image: imagesBody(image)[0] ?? null,
    publishedAt: article.publishedAt.toISOString(),
  };
}

@Controller()
export class StorefrontContentController {
  readonly #units: UnitOfWork;
  readonly #content: ShownContent;
  readonly #redirects: RedirectUseCases;
  readonly #reads: StorefrontReads;

  constructor(
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(ShownContent) content: ShownContent,
    @Inject(RedirectUseCases) redirects: RedirectUseCases,
    @Inject(StorefrontReads) reads: StorefrontReads,
  ) {
    this.#units = units;
    this.#content = content;
    this.#redirects = redirects;
    this.#reads = reads;
  }

  #answer<T>(
    { profile }: StorefrontCaller,
    body: T,
    tags: readonly CacheTag[],
    freshness: 'tagged' | 'brief' = 'tagged',
  ): Cacheable<T> {
    const store = cacheTags.store(encodeTypeId(ID_PREFIXES.store, profile.id));
    return cacheable(body, { tags: [store, ...tags], freshness });
  }

  #imagesOf({ context }: StorefrontCaller, articles: readonly ShownArticle[]): Promise<Images> {
    const ids = articles.flatMap(({ article }) => article.imageMediaId ?? []);
    return this.#reads.images(context, [...new Set<Uuid>(ids)]);
  }

  @Endpoint(listStorefrontPages)
  async pages(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { query }: RouteInput<typeof listStorefrontPages>,
  ): Answer<typeof listStorefrontPages> {
    const ids = query.ids ?? [];
    const pages = await this.#units.run(caller.context, () =>
      this.#content.pages(uuidsOf('page', ids)),
    );
    const data = pages.map(({ id, handle, title }) => ({
      id: encodeTypeId(ID_PREFIXES.page, id),
      handle,
      title,
    }));
    // Those asked for, not only those shown: one of the others may be published.
    return this.#answer(
      caller,
      { data },
      ids.map((id) => cacheTags.page(id)),
    );
  }

  @Endpoint(getStorefrontPage)
  async page(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getStorefrontPage>,
  ): Answer<typeof getStorefrontPage> {
    const page = found(
      await this.#units.run(caller.context, () =>
        this.#content.page(referenceOf('page', params.pageHandle)),
      ),
      'Page',
    );
    const id = encodeTypeId(ID_PREFIXES.page, page.id);
    return this.#answer(
      caller,
      {
        id,
        handle: page.handle,
        title: page.title,
        bodyHtml: page.bodyHtml,
        seo: { title: page.seoTitle, description: page.seoDescription },
        templateSuffix: page.templateSuffix,
        updatedAt: page.updatedAt.toISOString(),
      },
      [cacheTags.page(id)],
    );
  }

  @Endpoint(listStorefrontBlogs)
  async blogs(@CurrentStorefront() caller: StorefrontCaller): Answer<typeof listStorefrontBlogs> {
    const blogs = await this.#units.run(caller.context, () => this.#content.blogs());
    const data = blogs.map(blogBody);
    return this.#answer(
      caller,
      { data },
      data.map(({ id }) => cacheTags.blog(id)),
      'brief',
    );
  }

  @Endpoint(getStorefrontBlog)
  async blog(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getStorefrontBlog>,
  ): Answer<typeof getStorefrontBlog> {
    const blog = found(
      await this.#units.run(caller.context, () =>
        this.#content.blog(referenceOf('blog', params.blogHandle)),
      ),
      'Blog',
    );
    const body = blogBody(blog);
    return this.#answer(caller, body, [cacheTags.blog(body.id)]);
  }

  @Endpoint(listStorefrontArticles)
  async articles(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, query }: RouteInput<typeof listStorefrontArticles>,
  ): Answer<typeof listStorefrontArticles> {
    const sortKey = `${params.blogHandle}:${query.tag ?? ''}:publishedAt:desc`;
    const after = orProblem(decodeCursor(query.cursor, sortKey, ARTICLE_POSITION));
    const { blog, articles } = found(
      await this.#units.run(caller.context, () =>
        this.#content.articles(referenceOf('blog', params.blogHandle), {
          tag: query.tag ?? null,
          // Verified boundary: the cursor's schema checked that the identifier is a UUID.
          after: after === null ? null : { publishedAt: new Date(after[0]), id: after[1] as Uuid },
          limit: query.limit + 1,
        }),
      ),
      'Blog',
    );
    const listed = pageOf(articles, query.limit, sortKey, ({ article }) => [
      article.publishedAt.toISOString(),
      article.id,
    ]);
    const images = await this.#imagesOf(caller, listed.data);
    return this.#answer(
      caller,
      {
        data: listed.data.map((article) => articleSummaryBody(article, images)),
        page: listed.page,
      },
      [cacheTags.blog(encodeTypeId(ID_PREFIXES.blog, blog.id))],
      'brief',
    );
  }

  @Endpoint(getStorefrontArticle)
  async article(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof getStorefrontArticle>,
  ): Answer<typeof getStorefrontArticle> {
    const shown = found(
      await this.#units.run(caller.context, () =>
        this.#content.article(
          referenceOf('blog', params.blogHandle),
          referenceOf('article', params.articleHandle),
        ),
      ),
      'Article',
    );
    const { article } = shown;
    const body = articleSummaryBody(shown, await this.#imagesOf(caller, [shown]));
    return this.#answer(
      caller,
      {
        ...body,
        bodyHtml: article.bodyHtml,
        seo: { title: article.seoTitle, description: article.seoDescription },
        templateSuffix: article.templateSuffix,
        updatedAt: article.updatedAt.toISOString(),
      },
      [cacheTags.article(body.id), cacheTags.blog(body.blog.id)],
    );
  }

  @Endpoint(resolveStorefrontRedirect)
  async redirect(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { query }: RouteInput<typeof resolveStorefrontRedirect>,
  ): Answer<typeof resolveStorefrontRedirect> {
    const to = await this.#units.run(caller.context, () => this.#redirects.target(query.path));
    const store = encodeTypeId(ID_PREFIXES.store, caller.profile.id);
    return this.#answer(caller, { to }, [cacheTags.redirects(store)]);
  }
}
