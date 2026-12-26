// Pages, blogs and articles in the Admin API (API design §10.2; CNT-002, CNT-003). The tenant
// interceptor admits the caller to the store, checks `content:read` or `content:write` and opens the
// store's unit of work; `If-Match` arrives as `expectedVersion` (API design §6.2).
import { Controller, Inject } from '@nestjs/common';
import {
  createArticle,
  createBlog,
  createPage,
  deleteArticle,
  deleteBlog,
  deletePage,
  getArticle,
  getBlog,
  getPage,
  listArticles,
  listBlogs,
  listPages,
  type RouteInput,
  type RouteReplyBody,
  updateArticle,
  updateBlog,
  updatePage,
} from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import { MediaAccess } from '../../media/index.ts';
import { type ArticleRecord, PageUseCases } from '../application/pages.ts';
import {
  articleBody,
  articleChanges,
  articleSummaryBody,
  blogBody,
  pageBody,
  pageChanges,
  pageSummaryBody,
  uuidOf,
} from './page-bodies.ts';

type Reply<T extends Parameters<typeof Endpoint>[0], S extends 200 | 201 = 200> = Promise<
  RouteReplyBody<T, S>
>;

const AT_TIME = z.tuple([z.iso.datetime(), z.uuid()]);
const AT_TITLE = z.tuple([z.string(), z.uuid()]);

const fieldsOf = (body: object) => ({ fields: Object.keys(body).sort().join(',') });

@Controller()
export class PagesController {
  readonly #useCases: PageUseCases;
  readonly #media: MediaAccess;

  constructor(
    @Inject(PageUseCases) useCases: PageUseCases,
    @Inject(MediaAccess) media: MediaAccess,
  ) {
    this.#useCases = useCases;
    this.#media = media;
  }

  #imagesOf(articles: readonly ArticleRecord[]) {
    return this.#media.views(
      articles.flatMap(({ imageMediaId }) => (imageMediaId === null ? [] : [imageMediaId])),
    );
  }

  async #articleBody(article: ArticleRecord): Reply<typeof getArticle> {
    return articleBody(article, await this.#imagesOf([article]));
  }

  @Endpoint(listPages)
  async listPages(
    @ContractInput() { query }: RouteInput<typeof listPages>,
  ): Reply<typeof listPages> {
    const { field, direction } = query.sort;
    const sortKey = `${field}:${direction}`;
    const after = orProblem(
      decodeCursor(query.cursor, sortKey, field === 'title' ? AT_TITLE : AT_TIME),
    );
    const pages = await this.#useCases.listPages({
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      sort: query.sort,
      after:
        after === null
          ? null
          : {
              value: field === 'title' ? after[0] : new Date(after[0]),
              // Verified boundary: the cursor's schema checked that the identifier is a UUID.
              id: after[1] as Uuid,
            },
      search: query.q ?? null,
      ids: query.ids?.map((id) => uuidOf('page', id)),
    });
    const listed = pageOf(pages, query.limit, sortKey, (page) => [
      field === 'title' ? page.title : page.updatedAt.toISOString(),
      page.id,
    ]);
    return { data: listed.data.map(pageSummaryBody), page: listed.page };
  }

  @Endpoint(createPage)
  async createPage(
    @ContractInput() { body }: RouteInput<typeof createPage>,
  ): Reply<typeof createPage, 201> {
    const page = orProblem(
      await this.#useCases.createPage({ ...pageChanges(body), title: body.title }),
    );
    noteAudit({ title: page.title, handle: page.handle });
    return pageBody(page);
  }

  @Endpoint(getPage)
  async getPage(@ContractInput() { params }: RouteInput<typeof getPage>): Reply<typeof getPage> {
    return pageBody(orProblem(await this.#useCases.getPage(uuidOf('page', params.pageId))));
  }

  @Endpoint(updatePage)
  async updatePage(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updatePage>,
  ): Reply<typeof updatePage> {
    const outcome = orProblem(
      await this.#useCases.updatePage(
        uuidOf('page', params.pageId),
        expectedVersion,
        pageChanges(body),
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(pageBody(outcome.current));
    noteAudit(fieldsOf(body));
    return pageBody(outcome.document);
  }

  @Endpoint(deletePage)
  async deletePage(
    @ContractInput() { params, expectedVersion }: RouteInput<typeof deletePage>,
  ): Promise<void> {
    const outcome = orProblem(
      await this.#useCases.deletePage(uuidOf('page', params.pageId), expectedVersion),
    );
    if (outcome.kind === 'conflict') versionConflict(pageBody(outcome.current));
  }

  @Endpoint(listBlogs)
  async listBlogs(): Reply<typeof listBlogs> {
    const blogs = await this.#useCases.listBlogs();
    return { data: blogs.map(({ blog, articles }) => blogBody(blog, articles)) };
  }

  @Endpoint(createBlog)
  async createBlog(
    @ContractInput() { body }: RouteInput<typeof createBlog>,
  ): Reply<typeof createBlog, 201> {
    const blog = orProblem(
      await this.#useCases.createBlog({ ...pageChanges(body), title: body.title }),
    );
    noteAudit({ title: blog.title, handle: blog.handle });
    return blogBody(blog, 0);
  }

  @Endpoint(getBlog)
  async getBlog(@ContractInput() { params }: RouteInput<typeof getBlog>): Reply<typeof getBlog> {
    const id = uuidOf('blog', params.blogId);
    const blog = orProblem(await this.#useCases.getBlog(id));
    return blogBody(blog, await this.#useCases.articlesOf(id));
  }

  @Endpoint(updateBlog)
  async updateBlog(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateBlog>,
  ): Reply<typeof updateBlog> {
    const id = uuidOf('blog', params.blogId);
    const outcome = orProblem(
      await this.#useCases.updateBlog(id, expectedVersion, pageChanges(body)),
    );
    const articles = await this.#useCases.articlesOf(id);
    if (outcome.kind === 'conflict') versionConflict(blogBody(outcome.current, articles));
    noteAudit(fieldsOf(body));
    return blogBody(outcome.document, articles);
  }

  @Endpoint(deleteBlog)
  async deleteBlog(
    @ContractInput() { params, expectedVersion }: RouteInput<typeof deleteBlog>,
  ): Promise<void> {
    const id = uuidOf('blog', params.blogId);
    const articles = await this.#useCases.articlesOf(id);
    const outcome = orProblem(await this.#useCases.deleteBlog(id, expectedVersion));
    if (outcome.kind === 'conflict') versionConflict(blogBody(outcome.current, articles));
    noteAudit({ articles });
  }

  @Endpoint(listArticles)
  async listArticles(
    @ContractInput() { params, query }: RouteInput<typeof listArticles>,
  ): Reply<typeof listArticles> {
    const sortKey = `${params.blogId}:updatedAt:desc`;
    const after = orProblem(decodeCursor(query.cursor, sortKey, AT_TIME));
    const articles = orProblem(
      await this.#useCases.listArticles({
        blogId: uuidOf('blog', params.blogId),
        limit: query.limit + 1,
        // Verified boundary: the cursor's schema checked that the identifier is a UUID.
        after: after === null ? null : { updatedAt: new Date(after[0]), id: after[1] as Uuid },
        search: query.q ?? null,
      }),
    );
    const listed = pageOf(articles, query.limit, sortKey, (article) => [
      article.updatedAt.toISOString(),
      article.id,
    ]);
    const images = await this.#imagesOf(listed.data);
    return {
      data: listed.data.map((article) => articleSummaryBody(article, images)),
      page: listed.page,
    };
  }

  @Endpoint(createArticle)
  async createArticle(
    @ContractInput() { params, body }: RouteInput<typeof createArticle>,
  ): Reply<typeof createArticle, 201> {
    const article = orProblem(
      await this.#useCases.createArticle(uuidOf('blog', params.blogId), {
        ...articleChanges(body),
        title: body.title,
      }),
    );
    noteAudit({ title: article.title, handle: article.handle });
    return this.#articleBody(article);
  }

  @Endpoint(getArticle)
  async getArticle(
    @ContractInput() { params }: RouteInput<typeof getArticle>,
  ): Reply<typeof getArticle> {
    return this.#articleBody(
      orProblem(
        await this.#useCases.getArticle(
          uuidOf('blog', params.blogId),
          uuidOf('article', params.articleId),
        ),
      ),
    );
  }

  @Endpoint(updateArticle)
  async updateArticle(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateArticle>,
  ): Reply<typeof updateArticle> {
    const outcome = orProblem(
      await this.#useCases.updateArticle(
        uuidOf('blog', params.blogId),
        uuidOf('article', params.articleId),
        expectedVersion,
        articleChanges(body),
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(await this.#articleBody(outcome.current));
    noteAudit(fieldsOf(body));
    return this.#articleBody(outcome.document);
  }

  @Endpoint(deleteArticle)
  async deleteArticle(
    @ContractInput() { params, expectedVersion }: RouteInput<typeof deleteArticle>,
  ): Promise<void> {
    const outcome = orProblem(
      await this.#useCases.deleteArticle(
        uuidOf('blog', params.blogId),
        uuidOf('article', params.articleId),
        expectedVersion,
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(await this.#articleBody(outcome.current));
  }
}
