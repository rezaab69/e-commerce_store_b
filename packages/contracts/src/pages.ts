// Pages, blogs and articles in the Admin API (API design §10.2; CNT-002, CNT-003). Each is one
// versioned resource with rich text, SEO fields, a handle that is its address and, when the theme has
// one, an alternate template (THM-010). Shoppers see a page or an article from `publishedAt` on, and
// a blog always. Changing a handle keeps the old address alive with a redirect (CNT-004).
import { z } from 'zod';

import { HANDLE_PATTERN } from './catalog.ts';
import { idsFilter, listOf, pageQuery, searchParam, sortParam } from './list.ts';
import { MediaId, MediaImage } from './media.ts';
import { BlogId, PageId } from './menus.ts';
import { typeIdSchema } from './ids.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { TemplateSuffix } from './template-suffix.ts';
import { StoreId } from './tenancy.ts';

const pageTags = ['Pages'];
const blogTags = ['Blogs'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const ArticleId = typeIdSchema('article');

export const CONTENT_TITLE_MAX_LENGTH = 255;
export const CONTENT_HANDLE_MAX_LENGTH = 255;
export const CONTENT_BODY_MAX_LENGTH = 200_000;
export const ARTICLE_EXCERPT_MAX_LENGTH = 1_000;
export const ARTICLE_AUTHOR_MAX_LENGTH = 120;
export const ARTICLE_TAGS_MAX = 50;
export const ARTICLE_TAG_MAX_LENGTH = 60;
/** The most blogs of one store. */
export const BLOGS_MAX = 20;
const SEO_DESCRIPTION_MAX_LENGTH = 512;

const Handle = z.string().trim().toLowerCase().min(1).max(CONTENT_HANDLE_MAX_LENGTH);
const ContentHandle = Handle.regex(HANDLE_PATTERN).meta({
  description:
    'Its address: lowercase letters and digits of any script, in words joined by single hyphens.',
});

const Seo = z
  .object({ title: z.string().nullable(), description: z.string().nullable() })
  .meta({ id: 'ContentSeo', description: 'What search engines show; `null` falls back.' });

const SeoInput = z
  .strictObject({
    title: z.string().trim().max(CONTENT_TITLE_MAX_LENGTH).nullable().optional(),
    description: z.string().trim().max(SEO_DESCRIPTION_MAX_LENGTH).nullable().optional(),
  })
  .meta({ id: 'ContentSeoInput' });

const title = z.string().trim().min(1).max(CONTENT_TITLE_MAX_LENGTH);
const bodyHtml = z
  .string()
  .max(CONTENT_BODY_MAX_LENGTH)
  .meta({ description: 'Rich text; sanitized when stored, so read it back.' });
const publishedAt = Timestamp.nullable().meta({
  description:
    'From when shoppers see it, which may be in the future; `null` hides it. The present for one ' +
    'that is published without a time.',
});
const published = z.boolean().meta({
  description:
    'Publishes it now, or hides it. One that is published already keeps its time. Not together ' +
    'with `publishedAt`.',
});

const versionFields = { version: z.int().positive(), createdAt: Timestamp, updatedAt: Timestamp };

const notBoth = (body: { published?: unknown; publishedAt?: unknown }) =>
  body.published === undefined || body.publishedAt === undefined;
const NOT_BOTH = { path: ['published'], error: 'Give either published or publishedAt.' };

export const Page = z
  .object({
    id: PageId,
    title: z.string(),
    handle: z.string(),
    bodyHtml: z.string().meta({ description: 'Sanitized rich text (security §6.1).' }),
    templateSuffix: TemplateSuffix.nullable(),
    seo: Seo,
    publishedAt: Timestamp.nullable(),
    ...versionFields,
  })
  .meta({ id: 'Page', description: 'A page of the store’s own text (CNT-002).' });

export const PageSummary = Page.omit({ bodyHtml: true, seo: true }).meta({ id: 'PageSummary' });

const pageFields = {
  title: title.optional(),
  handle: ContentHandle.optional(),
  bodyHtml: bodyHtml.optional(),
  templateSuffix: TemplateSuffix.nullable().optional(),
  seo: SeoInput.optional(),
  published: published.optional(),
  publishedAt: publishedAt.optional(),
};

export const CreatePageRequest = z
  .strictObject({
    ...pageFields,
    title,
    handle: ContentHandle.optional().meta({ description: 'Made from the title when omitted.' }),
  })
  .refine(notBoth, NOT_BOTH)
  .meta({ id: 'CreatePageRequest', description: 'Hidden unless it is published.' });

export const UpdatePageRequest = z
  .strictObject(pageFields)
  .refine(notBoth, NOT_BOTH)
  .meta({ id: 'UpdatePageRequest', description: 'Omitted fields stay as they are.' });

export const Blog = z
  .object({
    id: BlogId,
    title: z.string(),
    handle: z.string(),
    templateSuffix: TemplateSuffix.nullable(),
    seo: Seo,
    articlesCount: z.int().nonnegative(),
    ...versionFields,
  })
  .meta({ id: 'Blog', description: 'A blog (CNT-003).' });

const blogFields = {
  title: title.optional(),
  handle: ContentHandle.optional(),
  templateSuffix: TemplateSuffix.nullable().optional(),
  seo: SeoInput.optional(),
};

export const CreateBlogRequest = z
  .strictObject({ ...blogFields, title })
  .meta({ id: 'CreateBlogRequest' });

export const UpdateBlogRequest = z.strictObject(blogFields).meta({ id: 'UpdateBlogRequest' });

export const ArticleImage = z
  .object({
    id: MediaId,
    alt: z.string().nullable(),
    width: z.int().positive().nullable(),
    height: z.int().positive().nullable(),
    image: MediaImage.nullable().meta({ description: '`null` while it is processed.' }),
  })
  .meta({ id: 'ArticleImage' });

export const Article = z
  .object({
    id: ArticleId,
    blogId: BlogId,
    title: z.string(),
    handle: z.string(),
    bodyHtml: z.string().meta({ description: 'Sanitized rich text (security §6.1).' }),
    excerpt: z.string().nullable().meta({ description: 'Plain text for lists and feeds.' }),
    authorName: z.string().nullable(),
    tags: z.array(z.string()),
    image: ArticleImage.nullable().meta({ description: '`null` also once it was deleted.' }),
    templateSuffix: TemplateSuffix.nullable(),
    seo: Seo,
    publishedAt: Timestamp.nullable(),
    ...versionFields,
  })
  .meta({ id: 'Article', description: 'An article of a blog (CNT-003).' });

export const ArticleSummary = Article.omit({ bodyHtml: true, seo: true, excerpt: true }).meta({
  id: 'ArticleSummary',
});

const articleFields = {
  ...pageFields,
  excerpt: z.string().trim().max(ARTICLE_EXCERPT_MAX_LENGTH).nullable().optional(),
  authorName: z.string().trim().max(ARTICLE_AUTHOR_MAX_LENGTH).nullable().optional(),
  tags: z
    .array(z.string().trim().min(1).max(ARTICLE_TAG_MAX_LENGTH))
    .max(ARTICLE_TAGS_MAX)
    .optional()
    .meta({ description: 'Kept once each, case aside.' }),
  imageId: MediaId.nullable().optional().meta({
    description: 'A ready image of the media library.',
  }),
};

export const CreateArticleRequest = z
  .strictObject({ ...articleFields, title })
  .refine(notBoth, NOT_BOTH)
  .meta({ id: 'CreateArticleRequest', description: 'Hidden unless it is published.' });

export const UpdateArticleRequest = z
  .strictObject(articleFields)
  .refine(notBoth, NOT_BOTH)
  .meta({ id: 'UpdateArticleRequest', description: 'Omitted fields stay as they are.' });

const storeParams = z.object({ storeId: StoreId });
const pageParams = storeParams.extend({ pageId: PageId });
const blogParams = storeParams.extend({ blogId: BlogId });
const articleParams = blogParams.extend({ articleId: ArticleId });

const PAGES_PATH = '/admin/v1/stores/{storeId}/pages';
const ONE_PAGE_PATH = `${PAGES_PATH}/{pageId}`;
const BLOGS_PATH = '/admin/v1/stores/{storeId}/blogs';
const ONE_BLOG_PATH = `${BLOGS_PATH}/{blogId}`;
const ARTICLES_PATH = `${ONE_BLOG_PATH}/articles`;
const ONE_ARTICLE_PATH = `${ARTICLES_PATH}/{articleId}`;

const refusals = { 401: Problem, 403: Problem, 404: Problem };
const HANDLE_RULE =
  'A taken `handle` answers 409. A new one keeps the old address alive with a redirect (CNT-004).';

export const listPages = defineRoute({
  operationId: 'listPages',
  surface: 'admin',
  method: 'GET',
  path: PAGES_PATH,
  summary: 'List pages',
  tags: pageTags,
  permission: 'content:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    sort: sortParam(['updatedAt', 'title'], '-updatedAt'),
    q: searchParam.meta({ description: 'Part of the title.' }),
    ids: idsFilter(PageId),
  }),
  responses: { 200: listOf(PageSummary).meta({ id: 'PageList' }), ...refusals, 422: Problem },
});

export const createPage = defineRoute({
  operationId: 'createPage',
  surface: 'admin',
  method: 'POST',
  path: PAGES_PATH,
  summary: 'Create a page',
  description: 'A taken `handle` answers 409.',
  tags: pageTags,
  permission: 'content:write',
  audit: 'page.created',
  params: storeParams,
  body: CreatePageRequest,
  responses: { 201: Page, ...refusals, 409: Problem, 422: Problem },
});

export const getPage = defineRoute({
  operationId: 'getPage',
  surface: 'admin',
  method: 'GET',
  path: ONE_PAGE_PATH,
  summary: 'Get a page',
  tags: pageTags,
  permission: 'content:read',
  versioned: true,
  params: pageParams,
  responses: { 200: Page, ...refusals },
});

export const updatePage = defineRoute({
  operationId: 'updatePage',
  surface: 'admin',
  method: 'PATCH',
  path: ONE_PAGE_PATH,
  summary: 'Change a page',
  description: `Needs \`If-Match\`. ${HANDLE_RULE}`,
  tags: pageTags,
  permission: 'content:write',
  audit: 'page.updated',
  versioned: true,
  params: pageParams,
  body: UpdatePageRequest,
  responses: { 200: Page, ...refusals, 409: Problem, 412: versionConflictOf(Page), 422: Problem },
});

export const deletePage = defineRoute({
  operationId: 'deletePage',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_PAGE_PATH,
  summary: 'Delete a page',
  description: 'Needs `If-Match`.',
  tags: pageTags,
  permission: 'content:write',
  audit: 'page.deleted',
  versioned: true,
  params: pageParams,
  responses: { 204: null, ...refusals, 412: versionConflictOf(Page) },
});

export const listBlogs = defineRoute({
  operationId: 'listBlogs',
  surface: 'admin',
  method: 'GET',
  path: BLOGS_PATH,
  summary: 'List blogs',
  description: `By title; a store has at most ${String(BLOGS_MAX)}.`,
  tags: blogTags,
  permission: 'content:read',
  params: storeParams,
  responses: {
    200: z.object({ data: z.array(Blog) }).meta({ id: 'BlogList' }),
    ...refusals,
  },
});

export const createBlog = defineRoute({
  operationId: 'createBlog',
  surface: 'admin',
  method: 'POST',
  path: BLOGS_PATH,
  summary: 'Create a blog',
  description: `A taken \`handle\` answers 409, and so does a store’s ${String(BLOGS_MAX + 1)}th blog.`,
  tags: blogTags,
  permission: 'content:write',
  audit: 'blog.created',
  params: storeParams,
  body: CreateBlogRequest,
  responses: { 201: Blog, ...refusals, 409: Problem, 422: Problem },
});

export const getBlog = defineRoute({
  operationId: 'getBlog',
  surface: 'admin',
  method: 'GET',
  path: ONE_BLOG_PATH,
  summary: 'Get a blog',
  tags: blogTags,
  permission: 'content:read',
  versioned: true,
  params: blogParams,
  responses: { 200: Blog, ...refusals },
});

export const updateBlog = defineRoute({
  operationId: 'updateBlog',
  surface: 'admin',
  method: 'PATCH',
  path: ONE_BLOG_PATH,
  summary: 'Change a blog',
  description: `Needs \`If-Match\`. ${HANDLE_RULE}`,
  tags: blogTags,
  permission: 'content:write',
  audit: 'blog.updated',
  versioned: true,
  params: blogParams,
  body: UpdateBlogRequest,
  responses: { 200: Blog, ...refusals, 409: Problem, 412: versionConflictOf(Blog), 422: Problem },
});

export const deleteBlog = defineRoute({
  operationId: 'deleteBlog',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_BLOG_PATH,
  summary: 'Delete a blog',
  description: 'Needs `If-Match`. Its articles go with it.',
  tags: blogTags,
  permission: 'content:write',
  audit: 'blog.deleted',
  versioned: true,
  params: blogParams,
  responses: { 204: null, ...refusals, 412: versionConflictOf(Blog) },
});

export const listArticles = defineRoute({
  operationId: 'listArticles',
  surface: 'admin',
  method: 'GET',
  path: ARTICLES_PATH,
  summary: 'List a blog’s articles',
  description: 'The last changed first.',
  tags: blogTags,
  permission: 'content:read',
  params: blogParams,
  query: z.object({ ...pageQuery, q: searchParam.meta({ description: 'Part of the title.' }) }),
  responses: { 200: listOf(ArticleSummary).meta({ id: 'ArticleList' }), ...refusals, 422: Problem },
});

export const createArticle = defineRoute({
  operationId: 'createArticle',
  surface: 'admin',
  method: 'POST',
  path: ARTICLES_PATH,
  summary: 'Create an article',
  description: 'A `handle` that another article of the blog has answers 409.',
  tags: blogTags,
  permission: 'content:write',
  audit: 'article.created',
  params: blogParams,
  body: CreateArticleRequest,
  responses: { 201: Article, ...refusals, 409: Problem, 422: Problem },
});

export const getArticle = defineRoute({
  operationId: 'getArticle',
  surface: 'admin',
  method: 'GET',
  path: ONE_ARTICLE_PATH,
  summary: 'Get an article',
  tags: blogTags,
  permission: 'content:read',
  versioned: true,
  params: articleParams,
  responses: { 200: Article, ...refusals },
});

export const updateArticle = defineRoute({
  operationId: 'updateArticle',
  surface: 'admin',
  method: 'PATCH',
  path: ONE_ARTICLE_PATH,
  summary: 'Change an article',
  description: `Needs \`If-Match\`. ${HANDLE_RULE}`,
  tags: blogTags,
  permission: 'content:write',
  audit: 'article.updated',
  versioned: true,
  params: articleParams,
  body: UpdateArticleRequest,
  responses: {
    200: Article,
    ...refusals,
    409: Problem,
    412: versionConflictOf(Article),
    422: Problem,
  },
});

export const deleteArticle = defineRoute({
  operationId: 'deleteArticle',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_ARTICLE_PATH,
  summary: 'Delete an article',
  description: 'Needs `If-Match`.',
  tags: blogTags,
  permission: 'content:write',
  audit: 'article.deleted',
  versioned: true,
  params: articleParams,
  responses: { 204: null, ...refusals, 412: versionConflictOf(Article) },
});

export const PAGE_ROUTES = Object.freeze([
  listPages,
  createPage,
  getPage,
  updatePage,
  deletePage,
  listBlogs,
  createBlog,
  getBlog,
  updateBlog,
  deleteBlog,
  listArticles,
  createArticle,
  getArticle,
  updateArticle,
  deleteArticle,
] as const);
