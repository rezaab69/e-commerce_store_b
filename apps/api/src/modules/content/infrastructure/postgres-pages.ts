// `tenant.pages`, `tenant.blogs` and `tenant.articles` (data model §8), in the open unit of work of a
// store: what the merchant edits, and what shoppers read of them. Changes at an expected version are
// conditional updates; a handle taken meanwhile fails in a savepoint of its own.
import type { Uuid } from '@sb/core';
import { articles, blogs, pages } from '@sb/db';
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  ArticleListQuery,
  ArticleRecord,
  ArticleRepository,
  ArticleState,
  BlogRecord,
  BlogRepository,
  BlogState,
  PageListQuery,
  PageRecord,
  PageRepository,
  PageState,
} from '../application/pages.ts';
import type {
  ContentEntry,
  ContentReference,
  ContentResource,
  ShownArticle,
  ShownArticlesQuery,
  ShownContentRepository,
} from '../application/shown-content.ts';
import { likeLiteral, violates } from './sql-helpers.ts';

type Saved = 'saved' | 'version_conflict' | 'handle_taken';

/** What a row says of itself; the store it is in is the unit of work's. */
function withoutStore<Row extends { readonly storeId: string }>(row: Row): Omit<Row, 'storeId'> {
  const own: Omit<Row, 'storeId'> & { storeId?: string } = { ...row };
  delete own.storeId;
  return own;
}

function pageOf(stored: typeof pages.$inferSelect): PageRecord {
  const { id, ...row } = withoutStore(stored);
  // Verified boundary: identifiers are the UUIDs the database holds.
  return { ...row, id: id as Uuid };
}

function blogOf(stored: typeof blogs.$inferSelect): BlogRecord {
  const { id, ...row } = withoutStore(stored);
  // Verified boundary: identifiers are the UUIDs the database holds.
  return { ...row, id: id as Uuid };
}

function articleOf(stored: typeof articles.$inferSelect): ArticleRecord {
  const { id, blogId, imageMediaId, ...row } = withoutStore(stored);
  // Verified boundary: identifiers are the UUIDs the database holds.
  return {
    ...row,
    id: id as Uuid,
    blogId: blogId as Uuid,
    imageMediaId: imageMediaId as Uuid | null,
  };
}

function pageValues(state: PageState) {
  return {
    title: state.title,
    handle: state.handle,
    bodyHtml: state.bodyHtml,
    templateSuffix: state.templateSuffix,
    seoTitle: state.seoTitle,
    seoDescription: state.seoDescription,
    publishedAt: state.publishedAt,
  };
}

function blogValues(state: BlogState) {
  return {
    title: state.title,
    handle: state.handle,
    templateSuffix: state.templateSuffix,
    seoTitle: state.seoTitle,
    seoDescription: state.seoDescription,
  };
}

function articleValues(state: ArticleState) {
  return {
    ...pageValues(state),
    blogId: state.blogId,
    authorName: state.authorName,
    excerpt: state.excerpt,
    tags: [...state.tags],
    imageMediaId: state.imageMediaId,
  };
}

/** The outcome of an update in a savepoint: `constraint` is the key of handles. */
async function replaced(
  run: () => Promise<readonly unknown[]>,
  constraint: string,
): Promise<Saved> {
  try {
    return (await run()).length === 0 ? 'version_conflict' : 'saved';
  } catch (error) {
    if (violates(error, constraint)) return 'handle_taken';
    throw error;
  }
}

class PostgresPages extends TenantRepository implements PageRepository {
  #own(id: Uuid): SQL | undefined {
    return and(this.ofStore(pages.storeId), eq(pages.id, id));
  }

  async list({ limit, sort, after, search, ids }: PageListQuery): Promise<readonly PageRecord[]> {
    const order = [pages[sort.field], pages.id];
    const rows = await this.tx
      .select()
      .from(pages)
      .where(
        and(
          this.ofStore(pages.storeId),
          search === null ? undefined : ilike(pages.title, `%${likeLiteral(search)}%`),
          ids === undefined ? undefined : inArray(pages.id, [...ids]),
          keysetAfter(order, sort.direction, after === null ? null : [after.value, after.id]),
        ),
      )
      .orderBy(...keysetOrder(order, sort.direction))
      .limit(limit);
    return rows.map(pageOf);
  }

  async find(id: Uuid): Promise<PageRecord | null> {
    const [row] = await this.tx.select().from(pages).where(this.#own(id));
    return row === undefined ? null : pageOf(row);
  }

  async handlesLike(base: string): Promise<readonly string[]> {
    const rows = await this.tx
      .select({ handle: pages.handle })
      .from(pages)
      .where(
        and(
          this.ofStore(pages.storeId),
          or(eq(pages.handle, base), sql`${pages.handle} like ${`${likeLiteral(base)}-%`}`),
        ),
      );
    return rows.map(({ handle }) => handle);
  }

  async insert(id: Uuid, state: PageState, now: Date): Promise<'saved' | 'handle_taken'> {
    const inserted = await this.tx
      .insert(pages)
      .values({
        ...pageValues(state),
        id,
        storeId: this.storeId,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: pages.id });
    return inserted.length === 0 ? 'handle_taken' : 'saved';
  }

  replace(id: Uuid, expectedVersion: number, state: PageState, now: Date): Promise<Saved> {
    return replaced(
      () =>
        this.tx.transaction((savepoint) =>
          savepoint
            .update(pages)
            .set({ ...pageValues(state), version: expectedVersion + 1, updatedAt: now })
            .where(and(this.#own(id), eq(pages.version, expectedVersion)))
            .returning({ id: pages.id }),
        ),
      'pages_store_id_handle_key',
    );
  }

  async delete(id: Uuid, expectedVersion: number): Promise<boolean> {
    const deleted = await this.tx
      .delete(pages)
      .where(and(this.#own(id), eq(pages.version, expectedVersion)))
      .returning({ id: pages.id });
    return deleted.length > 0;
  }
}

class PostgresBlogs extends TenantRepository implements BlogRepository {
  #own(id: Uuid): SQL | undefined {
    return and(this.ofStore(blogs.storeId), eq(blogs.id, id));
  }

  async list(): Promise<readonly BlogRecord[]> {
    const rows = await this.tx
      .select()
      .from(blogs)
      .where(this.ofStore(blogs.storeId))
      .orderBy(asc(blogs.title), asc(blogs.id));
    return rows.map(blogOf);
  }

  async lockCreation(): Promise<void> {
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`blogs:${this.storeId}`}, 0))`,
    );
  }

  async articlesCounts(): Promise<ReadonlyMap<Uuid, number>> {
    const rows = await this.tx
      .select({ blogId: articles.blogId, count: count() })
      .from(articles)
      .where(this.ofStore(articles.storeId))
      .groupBy(articles.blogId);
    // Verified boundary: identifiers are the UUIDs the database holds.
    return new Map(rows.map((row) => [row.blogId as Uuid, row.count]));
  }

  async find(id: Uuid): Promise<BlogRecord | null> {
    const [row] = await this.tx.select().from(blogs).where(this.#own(id));
    return row === undefined ? null : blogOf(row);
  }

  async handlesLike(base: string): Promise<readonly string[]> {
    const rows = await this.tx
      .select({ handle: blogs.handle })
      .from(blogs)
      .where(
        and(
          this.ofStore(blogs.storeId),
          or(eq(blogs.handle, base), sql`${blogs.handle} like ${`${likeLiteral(base)}-%`}`),
        ),
      );
    return rows.map(({ handle }) => handle);
  }

  async insert(id: Uuid, state: BlogState, now: Date): Promise<'saved' | 'handle_taken'> {
    const inserted = await this.tx
      .insert(blogs)
      .values({
        ...blogValues(state),
        id,
        storeId: this.storeId,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: blogs.id });
    return inserted.length === 0 ? 'handle_taken' : 'saved';
  }

  replace(id: Uuid, expectedVersion: number, state: BlogState, now: Date): Promise<Saved> {
    return replaced(
      () =>
        this.tx.transaction((savepoint) =>
          savepoint
            .update(blogs)
            .set({ ...blogValues(state), version: expectedVersion + 1, updatedAt: now })
            .where(and(this.#own(id), eq(blogs.version, expectedVersion)))
            .returning({ id: blogs.id }),
        ),
      'blogs_store_id_handle_key',
    );
  }

  async delete(id: Uuid, expectedVersion: number): Promise<boolean> {
    // Its articles go with it (`on delete cascade`).
    const deleted = await this.tx
      .delete(blogs)
      .where(and(this.#own(id), eq(blogs.version, expectedVersion)))
      .returning({ id: blogs.id });
    return deleted.length > 0;
  }
}

class PostgresArticles extends TenantRepository implements ArticleRepository {
  #own(id: Uuid): SQL | undefined {
    return and(this.ofStore(articles.storeId), eq(articles.id, id));
  }

  async list({
    blogId,
    limit,
    after,
    search,
  }: ArticleListQuery): Promise<readonly ArticleRecord[]> {
    const order = [articles.updatedAt, articles.id];
    const rows = await this.tx
      .select()
      .from(articles)
      .where(
        and(
          this.ofStore(articles.storeId),
          eq(articles.blogId, blogId),
          search === null ? undefined : ilike(articles.title, `%${likeLiteral(search)}%`),
          keysetAfter(order, 'desc', after === null ? null : [after.updatedAt, after.id]),
        ),
      )
      .orderBy(...keysetOrder(order, 'desc'))
      .limit(limit);
    return rows.map(articleOf);
  }

  async publishedHandles(blogId: Uuid): Promise<readonly string[]> {
    const rows = await this.tx
      .select({ handle: articles.handle })
      .from(articles)
      .where(
        and(
          this.ofStore(articles.storeId),
          eq(articles.blogId, blogId),
          isNotNull(articles.publishedAt),
        ),
      );
    return rows.map(({ handle }) => handle);
  }

  async find(id: Uuid): Promise<ArticleRecord | null> {
    const [row] = await this.tx.select().from(articles).where(this.#own(id));
    return row === undefined ? null : articleOf(row);
  }

  async handlesLike(
    base: string,
    { blogId }: Omit<ArticleState, 'handle'>,
  ): Promise<readonly string[]> {
    const rows = await this.tx
      .select({ handle: articles.handle })
      .from(articles)
      .where(
        and(
          this.ofStore(articles.storeId),
          eq(articles.blogId, blogId),
          or(eq(articles.handle, base), sql`${articles.handle} like ${`${likeLiteral(base)}-%`}`),
        ),
      );
    return rows.map(({ handle }) => handle);
  }

  async insert(id: Uuid, state: ArticleState, now: Date): Promise<'saved' | 'handle_taken'> {
    const inserted = await this.tx
      .insert(articles)
      .values({
        ...articleValues(state),
        id,
        storeId: this.storeId,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: articles.id });
    return inserted.length === 0 ? 'handle_taken' : 'saved';
  }

  replace(id: Uuid, expectedVersion: number, state: ArticleState, now: Date): Promise<Saved> {
    return replaced(
      () =>
        this.tx.transaction((savepoint) =>
          savepoint
            .update(articles)
            .set({ ...articleValues(state), version: expectedVersion + 1, updatedAt: now })
            .where(and(this.#own(id), eq(articles.version, expectedVersion)))
            .returning({ id: articles.id }),
        ),
      'articles_store_id_blog_id_handle_key',
    );
  }

  async delete(id: Uuid, expectedVersion: number): Promise<boolean> {
    const deleted = await this.tx
      .delete(articles)
      .where(and(this.#own(id), eq(articles.version, expectedVersion)))
      .returning({ id: articles.id });
    return deleted.length > 0;
  }

  async mediaUses(mediaId: Uuid): Promise<number> {
    const [row] = await this.tx
      .select({ count: count() })
      .from(articles)
      .where(and(this.ofStore(articles.storeId), eq(articles.imageMediaId, mediaId)));
    return row?.count ?? 0;
  }

  async releaseMedia(mediaId: Uuid, now: Date): Promise<readonly ArticleRecord[]> {
    const rows = await this.tx
      .update(articles)
      .set({ imageMediaId: null, version: sql`${articles.version} + 1`, updatedAt: now })
      .where(and(this.ofStore(articles.storeId), eq(articles.imageMediaId, mediaId)))
      .returning();
    return rows.map(articleOf);
  }
}

type PublishedArticle = ShownArticle['article'];

function publishedOf(row: typeof articles.$inferSelect): PublishedArticle {
  const { publishedAt } = row;
  if (publishedAt === null) throw new Error(`Article ${row.id} was read as published`);
  return { ...articleOf(row), publishedAt };
}

class PostgresShownContent extends TenantRepository implements ShownContentRepository {
  #shownPages(now: Date): SQL | undefined {
    return and(this.ofStore(pages.storeId), lte(pages.publishedAt, now));
  }

  #shownArticles(now: Date): SQL | undefined {
    return and(this.ofStore(articles.storeId), lte(articles.publishedAt, now));
  }

  async page(reference: ContentReference, now: Date): Promise<PageRecord | null> {
    const [row] = await this.tx
      .select()
      .from(pages)
      .where(
        and(
          this.#shownPages(now),
          'id' in reference ? eq(pages.id, reference.id) : eq(pages.handle, reference.handle),
        ),
      );
    return row === undefined ? null : pageOf(row);
  }

  async pages(ids: readonly Uuid[], now: Date): Promise<readonly PageRecord[]> {
    const rows = await this.tx
      .select()
      .from(pages)
      .where(and(this.#shownPages(now), inArray(pages.id, [...ids])));
    const found = new Map(rows.map((row) => [row.id, pageOf(row)]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }

  async blog(reference: ContentReference): Promise<BlogRecord | null> {
    const [row] = await this.tx
      .select()
      .from(blogs)
      .where(
        and(
          this.ofStore(blogs.storeId),
          'id' in reference ? eq(blogs.id, reference.id) : eq(blogs.handle, reference.handle),
        ),
      );
    return row === undefined ? null : blogOf(row);
  }

  async blogs(): Promise<readonly BlogRecord[]> {
    const rows = await this.tx
      .select()
      .from(blogs)
      .where(this.ofStore(blogs.storeId))
      .orderBy(asc(blogs.title), asc(blogs.id));
    return rows.map(blogOf);
  }

  async articles(
    { blogId, tag, after, limit }: ShownArticlesQuery,
    now: Date,
  ): Promise<readonly PublishedArticle[]> {
    const order = [articles.publishedAt, articles.id];
    const rows = await this.tx
      .select()
      .from(articles)
      .where(
        and(
          this.#shownArticles(now),
          eq(articles.blogId, blogId),
          tag === null
            ? undefined
            : sql`exists (select 1 from unnest(${articles.tags}) as tag where lower(tag) = lower(${tag}))`,
          keysetAfter(order, 'desc', after === null ? null : [after.publishedAt, after.id]),
        ),
      )
      .orderBy(...keysetOrder(order, 'desc'))
      .limit(limit);
    return rows.map(publishedOf);
  }

  async article(
    blogId: Uuid,
    reference: ContentReference,
    now: Date,
  ): Promise<PublishedArticle | null> {
    const [row] = await this.tx
      .select()
      .from(articles)
      .where(
        and(
          this.#shownArticles(now),
          eq(articles.blogId, blogId),
          'id' in reference ? eq(articles.id, reference.id) : eq(articles.handle, reference.handle),
        ),
      );
    return row === undefined ? null : publishedOf(row);
  }

  async counts(now: Date): Promise<Readonly<Record<ContentResource, number>>> {
    const [page] = await this.tx.select({ n: count() }).from(pages).where(this.#shownPages(now));
    const [blog] = await this.tx
      .select({ n: count() })
      .from(blogs)
      .where(this.ofStore(blogs.storeId));
    const [article] = await this.tx
      .select({ n: count() })
      .from(articles)
      .where(this.#shownArticles(now));
    return { pages: page?.n ?? 0, blogs: blog?.n ?? 0, articles: article?.n ?? 0 };
  }

  async entries(
    resource: ContentResource,
    { offset, limit }: { readonly offset: number; readonly limit: number },
    now: Date,
  ): Promise<readonly ContentEntry[]> {
    switch (resource) {
      case 'pages':
        return this.tx
          .select({ handle: pages.handle, updatedAt: pages.updatedAt })
          .from(pages)
          .where(this.#shownPages(now))
          .orderBy(asc(pages.id))
          .offset(offset)
          .limit(limit);
      case 'blogs':
        return this.tx
          .select({ handle: blogs.handle, updatedAt: blogs.updatedAt })
          .from(blogs)
          .where(this.ofStore(blogs.storeId))
          .orderBy(asc(blogs.id))
          .offset(offset)
          .limit(limit);
      case 'articles':
        return this.tx
          .select({
            handle: sql<string>`${blogs.handle} || '/' || ${articles.handle}`,
            updatedAt: articles.updatedAt,
          })
          .from(articles)
          .innerJoin(blogs, and(eq(blogs.storeId, articles.storeId), eq(blogs.id, articles.blogId)))
          .where(this.#shownArticles(now))
          .orderBy(desc(articles.id))
          .offset(offset)
          .limit(limit);
    }
  }
}

type Units = Pick<UnitOfWork, 'scope'>;

/** Repositories of the open unit's store, per use; outside a unit of work they throw. */
export const pageRepositoryOf = (units: Units) => (): PageRepository =>
  new PostgresPages(units.scope);
export const blogRepositoryOf = (units: Units) => (): BlogRepository =>
  new PostgresBlogs(units.scope);
export const articleRepositoryOf = (units: Units) => (): ArticleRepository =>
  new PostgresArticles(units.scope);
export const shownContentRepositoryOf = (units: Units) => (): ShownContentRepository =>
  new PostgresShownContent(units.scope);
