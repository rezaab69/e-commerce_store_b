// The Admin API's bodies of pages, blogs and articles (API design §10.2), and what a request changes.
import type { getArticle, getBlog, getPage, RouteReplyBody } from '@sb/contracts';
import {
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  type IdEntity,
  notFoundError,
  type Uuid,
} from '@sb/core';

import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import type { MediaView } from '../../media/index.ts';
import type {
  ArticleChanges,
  ArticleRecord,
  BlogRecord,
  PageChanges,
  PageRecord,
} from '../application/pages.ts';

type PageBody = RouteReplyBody<typeof getPage, 200>;
type BlogBody = RouteReplyBody<typeof getBlog, 200>;
type ArticleBody = RouteReplyBody<typeof getArticle, 200>;

const NAMES = {
  page: 'Page',
  blog: 'Blog',
  article: 'Article',
  media: 'Image',
  redirect: 'Redirect',
} as const satisfies Partial<Record<IdEntity, string>>;

/** The UUID of a TypeID the contract has checked; one of another kind is not found. */
export function uuidOf(entity: keyof typeof NAMES, id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES[entity], id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(NAMES[entity]));
  return decoded.value;
}

const versionOf = ({
  version,
  createdAt,
  updatedAt,
}: Pick<PageRecord, 'version' | 'createdAt' | 'updatedAt'>) => ({
  version,
  createdAt: createdAt.toISOString(),
  updatedAt: updatedAt.toISOString(),
});

export function pageSummaryBody(page: PageRecord): Omit<PageBody, 'bodyHtml' | 'seo'> {
  return {
    id: encodeTypeId(ID_PREFIXES.page, page.id),
    title: page.title,
    handle: page.handle,
    templateSuffix: page.templateSuffix,
    publishedAt: page.publishedAt?.toISOString() ?? null,
    ...versionOf(page),
  };
}

export function pageBody(page: PageRecord): PageBody {
  return {
    ...pageSummaryBody(page),
    bodyHtml: page.bodyHtml,
    seo: { title: page.seoTitle, description: page.seoDescription },
  };
}

export function blogBody(blog: BlogRecord, articlesCount: number): BlogBody {
  return {
    id: encodeTypeId(ID_PREFIXES.blog, blog.id),
    title: blog.title,
    handle: blog.handle,
    templateSuffix: blog.templateSuffix,
    seo: { title: blog.seoTitle, description: blog.seoDescription },
    articlesCount,
    ...versionOf(blog),
  };
}

function imageBody(image: MediaView | undefined): ArticleBody['image'] {
  if (image === undefined) return null;
  return {
    id: encodeTypeId(ID_PREFIXES.media, image.id),
    alt: image.alt,
    width: image.width,
    height: image.height,
    image:
      image.image === null
        ? null
        : {
            thumbnailUrl: image.image.thumbnailUrl,
            sizes: image.image.sizes.map((size) => ({ ...size })),
          },
  };
}

type Images = ReadonlyMap<Uuid, MediaView>;

export function articleSummaryBody(
  article: ArticleRecord,
  images: Images,
): Omit<ArticleBody, 'bodyHtml' | 'seo' | 'excerpt'> {
  return {
    id: encodeTypeId(ID_PREFIXES.article, article.id),
    blogId: encodeTypeId(ID_PREFIXES.blog, article.blogId),
    title: article.title,
    handle: article.handle,
    authorName: article.authorName,
    tags: [...article.tags],
    image: article.imageMediaId === null ? null : imageBody(images.get(article.imageMediaId)),
    templateSuffix: article.templateSuffix,
    publishedAt: article.publishedAt?.toISOString() ?? null,
    ...versionOf(article),
  };
}

export function articleBody(article: ArticleRecord, images: Images): ArticleBody {
  return {
    ...articleSummaryBody(article, images),
    bodyHtml: article.bodyHtml,
    excerpt: article.excerpt,
    seo: { title: article.seoTitle, description: article.seoDescription },
  };
}

/** A request's fields, as the contract has them; an omitted one is `undefined`. */
interface PageRequest {
  readonly title?: string | undefined;
  readonly handle?: string | undefined;
  readonly bodyHtml?: string | undefined;
  readonly templateSuffix?: string | null | undefined;
  readonly seo?:
    | {
        readonly title?: string | null | undefined;
        readonly description?: string | null | undefined;
      }
    | undefined;
  readonly published?: boolean | undefined;
  readonly publishedAt?: string | null | undefined;
}

interface ArticleRequest extends PageRequest {
  readonly authorName?: string | null | undefined;
  readonly excerpt?: string | null | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly imageId?: string | null | undefined;
}

export function pageChanges(body: PageRequest): PageChanges {
  return {
    ...(body.title === undefined ? {} : { title: body.title }),
    ...(body.handle === undefined ? {} : { handle: body.handle }),
    ...(body.bodyHtml === undefined ? {} : { bodyHtml: body.bodyHtml }),
    ...(body.templateSuffix === undefined ? {} : { templateSuffix: body.templateSuffix }),
    ...(body.seo?.title === undefined ? {} : { seoTitle: body.seo.title }),
    ...(body.seo?.description === undefined ? {} : { seoDescription: body.seo.description }),
    ...(body.published === undefined ? {} : { published: body.published }),
    ...(body.publishedAt === undefined
      ? {}
      : { publishedAt: body.publishedAt === null ? null : new Date(body.publishedAt) }),
  };
}

export function articleChanges(body: ArticleRequest): ArticleChanges {
  return {
    ...pageChanges(body),
    ...(body.authorName === undefined ? {} : { authorName: body.authorName }),
    ...(body.excerpt === undefined ? {} : { excerpt: body.excerpt }),
    ...(body.tags === undefined ? {} : { tags: body.tags }),
    ...(body.imageId === undefined
      ? {}
      : { imageMediaId: body.imageId === null ? null : uuidOf('media', body.imageId) }),
  };
}
