// `tenant.reviews`, `tenant.product_ratings` and `tenant.review_requests` (data model §9), in the
// open unit of work of a store.
import type { Uuid } from '@sb/core';
import { productRatings, reviewRequests, reviews } from '@sb/db';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';

import { keysetAfter } from '../../../runtime/database/keyset.ts';
import { containing } from '../../../runtime/database/like.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  ProductRating,
  ReviewQuery,
  ReviewRecord,
  ReviewRepository,
} from '../application/ports.ts';

function reviewOf(row: typeof reviews.$inferSelect): ReviewRecord {
  const { rating, title, body, authorName, status, createdAt, updatedAt } = row;
  return {
    // Verified boundary: identifiers are the UUIDs the database holds, and only `insert` and
    // `update` below write the suspicions.
    id: row.id as Uuid,
    productId: row.productId as Uuid,
    orderId: row.orderId as Uuid,
    rating,
    title,
    body,
    authorName,
    status,
    suspicions: row.suspicions as ReviewRecord['suspicions'],
    createdAt,
    updatedAt,
  };
}

class PostgresReviews extends TenantRepository implements ReviewRepository {
  async list(query: ReviewQuery): Promise<readonly ReviewRecord[]> {
    const pattern = query.search === undefined ? null : containing(query.search);
    const rows = await this.tx
      .select()
      .from(reviews)
      .where(
        and(
          this.ofStore(reviews.storeId),
          keysetAfter(
            [reviews.createdAt, reviews.id],
            'desc',
            query.after === null ? null : [query.after.at, query.after.id],
          ),
          pattern === null
            ? undefined
            : or(
                sql`${reviews.title} ilike ${pattern}`,
                sql`${reviews.body} ilike ${pattern}`,
                sql`${reviews.authorName} ilike ${pattern}`,
              ),
          query.status === undefined ? undefined : eq(reviews.status, query.status),
          query.rating === undefined ? undefined : eq(reviews.rating, query.rating),
          query.productId === undefined ? undefined : eq(reviews.productId, query.productId),
        ),
      )
      .orderBy(desc(reviews.createdAt), desc(reviews.id))
      .limit(query.limit);
    return rows.map(reviewOf);
  }

  async find(id: Uuid): Promise<ReviewRecord | null> {
    const [row] = await this.tx.select().from(reviews).where(this.#is(id)).for('update');
    return row === undefined ? null : reviewOf(row);
  }

  async ofOrder(
    orderId: Uuid,
    { lock }: { readonly lock: boolean },
  ): Promise<readonly ReviewRecord[]> {
    const query = this.tx
      .select()
      .from(reviews)
      .where(and(this.ofStore(reviews.storeId), eq(reviews.orderId, orderId)));
    return (await (lock ? query.for('update') : query)).map(reviewOf);
  }

  async insert(review: ReviewRecord): Promise<boolean> {
    const rows = await this.tx
      .insert(reviews)
      .values({ ...review, storeId: this.storeId, suspicions: [...review.suspicions] })
      .onConflictDoNothing({ target: [reviews.storeId, reviews.orderId, reviews.productId] })
      .returning({ id: reviews.id });
    return rows.length > 0;
  }

  async update({
    id,
    rating,
    title,
    body,
    authorName,
    status,
    suspicions,
    updatedAt,
  }: ReviewRecord): Promise<void> {
    await this.tx
      .update(reviews)
      .set({
        rating,
        title,
        body,
        authorName,
        status,
        suspicions: [...suspicions],
        updatedAt,
      })
      .where(this.#is(id));
  }

  async delete(id: Uuid): Promise<void> {
    await this.tx.delete(reviews).where(this.#is(id));
  }

  async recount(productId: Uuid, now: Date): Promise<void> {
    // Two reviews of one product, published at once, would each count without the other.
    await this.tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`rating:${this.storeId}:${productId}`}, 0))`,
    );
    const [counted] = await this.tx
      .select({
        count: sql<number>`count(*)::int`,
        sum: sql<number>`coalesce(sum(${reviews.rating}), 0)::int`,
      })
      .from(reviews)
      .where(
        and(
          this.ofStore(reviews.storeId),
          eq(reviews.productId, productId),
          eq(reviews.status, 'published'),
        ),
      );
    const totals = {
      reviewsCount: counted?.count ?? 0,
      ratingSum: counted?.sum ?? 0,
      updatedAt: now,
    };
    await this.tx
      .insert(productRatings)
      .values({ ...totals, storeId: this.storeId, productId })
      .onConflictDoUpdate({
        target: [productRatings.storeId, productRatings.productId],
        set: totals,
      });
  }

  async ratingsOf(productIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, ProductRating>> {
    const rows = await this.tx
      .select()
      .from(productRatings)
      .where(
        and(
          this.ofStore(productRatings.storeId),
          inArray(productRatings.productId, [...productIds]),
        ),
      );
    return new Map(
      rows
        .filter(({ reviewsCount }) => reviewsCount > 0)
        .map(({ productId, reviewsCount, ratingSum }) => [
          productId as Uuid,
          { count: reviewsCount, sum: ratingSum },
        ]),
    );
  }

  async noteRequest(orderId: Uuid, now: Date): Promise<boolean> {
    const rows = await this.tx
      .insert(reviewRequests)
      .values({ storeId: this.storeId, orderId, requestedAt: now })
      .onConflictDoNothing({ target: [reviewRequests.storeId, reviewRequests.orderId] })
      .returning({ id: reviewRequests.id });
    return rows.length > 0;
  }

  #is(id: Uuid) {
    return and(this.ofStore(reviews.storeId), eq(reviews.id, id));
  }
}

export function reviewsOf(units: Pick<UnitOfWork, 'scope'>): () => ReviewRepository {
  return () => new PostgresReviews(units.scope);
}
