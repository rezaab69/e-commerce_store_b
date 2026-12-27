// Reviews of products (CAT-011; API design §10.2, §10.3), in the store's open unit of work: what
// shoppers write from the page of their order, what staff do with it, and what others are shown.
import { type AppError, err, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import type { MediaView } from '../../media/index.ts';
import {
  reviewableLines,
  type ReviewStatus,
  type ReviewText,
  statusOf,
  suspicionsOf,
} from '../domain/review.ts';
import type {
  ProductRating,
  ReviewDependencies,
  ReviewQuery,
  ReviewRecord,
  TimePosition,
} from './ports.ts';

const NOT_FOUND = notFoundError('Review');
const DAY_MS = 24 * 60 * 60_000;
/** For how long after its day an order is still asked: a worker that stood still catches up. */
const REQUEST_SPAN_DAYS = 7;
/** Before every identifier there is. */
const FIRST_ID = '00000000-0000-0000-0000-000000000000' as Uuid;
/** Orders asked in one unit of work. */
export const REQUEST_BATCH = 100;

export interface ReviewableItem {
  readonly productId: Uuid;
  readonly title: string;
  readonly image: MediaView | null;
  readonly review: ReviewRecord | null;
}

export interface ListedReview extends ReviewRecord {
  readonly productTitle: string;
  readonly orderName: string;
}

export class Reviews {
  readonly #deps: ReviewDependencies;

  constructor(deps: ReviewDependencies) {
    this.#deps = deps;
  }

  /** What whoever has the order's page can review. */
  async itemsOf(orderToken: string): Promise<Result<readonly ReviewableItem[], AppError>> {
    const found = await this.#reviewable(orderToken);
    if (!found.ok) return found;
    const { orderId, lines } = found.value;
    const written = await this.#deps.reviews().ofOrder(orderId, { lock: false });
    const images = await this.#deps.images(lines.flatMap(({ imageId }) => imageId ?? []));
    return ok(
      lines.map(({ productId, title, imageId }) => ({
        productId,
        title,
        image: imageId === null ? null : (images.get(imageId) ?? null),
        review: written.find((review) => review.productId === productId) ?? null,
      })),
    );
  }

  /** Once for each product of an order; again, it takes the place of what was there. */
  async write(
    orderToken: string,
    productId: Uuid,
    text: ReviewText,
  ): Promise<Result<ReviewableItem, AppError>> {
    const found = await this.#reviewable(orderToken);
    if (!found.ok) return found;
    const { orderId, lines } = found.value;
    const line = lines.find((one) => one.productId === productId);
    if (line === undefined) return err(notFoundError('Product'));
    const repository = this.#deps.reviews();
    const { moderation } = await this.#deps.settings();
    const suspicions = suspicionsOf(text);
    const now = this.#deps.clock.now();
    const current = (await repository.ofOrder(orderId, { lock: true })).find(
      (review) => review.productId === productId,
    );
    const review: ReviewRecord = {
      ...text,
      id: current?.id ?? this.#deps.ids.next(),
      productId,
      orderId,
      // Staff said no to this shopper once: they look at the next words too.
      status: current?.status === 'rejected' ? 'pending' : statusOf(moderation, suspicions),
      suspicions,
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
    };
    if (current !== undefined) await repository.update(review);
    // Sent twice at the same moment: the first one stands, and the shopper sees it.
    else if (!(await repository.insert(review))) return this.#itemOf(orderToken, productId);
    if (review.status === 'published' || current?.status === 'published') {
      await this.#shownChanged(review, now);
    }
    return this.#itemOf(orderToken, productId);
  }

  async list(query: ReviewQuery): Promise<readonly ListedReview[]> {
    return this.#listed(await this.#deps.reviews().list(query));
  }

  /** Staff show it to shoppers, or do not. */
  async moderate(
    id: Uuid,
    status: Exclude<ReviewStatus, 'pending'>,
  ): Promise<Result<ListedReview, AppError>> {
    const repository = this.#deps.reviews();
    const current = await repository.find(id);
    if (current === null) return err(NOT_FOUND);
    const now = this.#deps.clock.now();
    const review = { ...current, status, updatedAt: now };
    if (current.status !== status) {
      await repository.update(review);
      if (status === 'published' || current.status === 'published') {
        await this.#shownChanged(review, now);
      }
    }
    const [listed] = await this.#listed([review]);
    return listed === undefined ? err(NOT_FOUND) : ok(listed);
  }

  async delete(id: Uuid): Promise<Result<ReviewRecord, AppError>> {
    const repository = this.#deps.reviews();
    const current = await repository.find(id);
    if (current === null) return err(NOT_FOUND);
    await repository.delete(id);
    if (current.status === 'published') {
      await this.#shownChanged(current, this.#deps.clock.now());
    }
    return ok(current);
  }

  /** What a person wrote about what they bought, for their copy of their data (P7.6.1). */
  async writtenFor(orderIds: readonly Uuid[]): Promise<readonly Record<string, unknown>[]> {
    return (await this.#ofOrders(orderIds)).map(
      ({ authorName, body, createdAt, rating, status, title }) => ({
        authorName,
        rating,
        title,
        body,
        status,
        createdAt,
      }),
    );
  }

  /** Deletes them: they are the person's own words, and the ratings are counted without them. */
  async forget(orderIds: readonly Uuid[]): Promise<void> {
    for (const { id } of await this.#ofOrders(orderIds)) await this.delete(id);
  }

  async #ofOrders(orderIds: readonly Uuid[]): Promise<readonly ReviewRecord[]> {
    const written: ReviewRecord[] = [];
    for (const orderId of orderIds) {
      written.push(...(await this.#deps.reviews().ofOrder(orderId, { lock: true })));
    }
    return written;
  }

  /** What shoppers see of a product's reviews. */
  published(
    productId: Uuid,
    page: { readonly after: TimePosition | null; readonly limit: number },
  ): Promise<readonly ReviewRecord[]> {
    return this.#deps.reviews().list({ ...page, productId, status: 'published' });
  }

  /** Products without a published review are absent. */
  async ratingsOf(productIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, ProductRating>> {
    return productIds.length === 0 ? new Map() : this.#deps.reviews().ratingsOf(productIds);
  }

  /**
   * Asks for reviews of the orders that were sent as many days ago as the store says, a batch at a
   * time from `after`; how many, and where the next batch begins (`null` after the last).
   */
  async request(
    after: TimePosition | null,
  ): Promise<{ readonly requested: number; readonly next: TimePosition | null }> {
    const { requestEmails, requestAfterDays } = await this.#deps.settings();
    if (!requestEmails) return { requested: 0, next: null };
    const now = this.#deps.clock.now();
    const until = now.getTime() - requestAfterDays * DAY_MS;
    const due = await this.#deps.orders.sentBetween(
      after ?? { at: new Date(until - REQUEST_SPAN_DAYS * DAY_MS), id: FIRST_ID },
      new Date(until),
      REQUEST_BATCH,
    );
    let requested = 0;
    for (const { id: orderId } of due) {
      if (!(await this.#deps.reviews().noteRequest(orderId, now))) continue;
      await this.#deps.events.requested(orderId, now);
      requested += 1;
    }
    return { requested, next: due.length < REQUEST_BATCH ? null : (due.at(-1) ?? null) };
  }

  async #reviewable(orderToken: string) {
    const order = await this.#deps.orders.byToken(orderToken);
    if (!order.ok) return order;
    const lines = reviewableLines(order.value);
    const live = await this.#deps.products.titles(lines.map(({ productId }) => productId));
    return ok({
      orderId: order.value.order.id,
      lines: lines.filter(({ productId }) => live.has(productId)),
    });
  }

  async #itemOf(orderToken: string, productId: Uuid): Promise<Result<ReviewableItem, AppError>> {
    const items = await this.itemsOf(orderToken);
    if (!items.ok) return items;
    const item = items.value.find((one) => one.productId === productId);
    return item === undefined ? err(notFoundError('Product')) : ok(item);
  }

  async #listed(reviews: readonly ReviewRecord[]): Promise<readonly ListedReview[]> {
    const titles = await this.#deps.products.titles(reviews.map(({ productId }) => productId));
    const names = await this.#deps.orders.names(reviews.map(({ orderId }) => orderId));
    return reviews.map((review) => ({
      ...review,
      productTitle: titles.get(review.productId) ?? '',
      orderName: names.get(review.orderId) ?? '',
    }));
  }

  async #shownChanged(review: ReviewRecord, now: Date): Promise<void> {
    await this.#deps.reviews().recount(review.productId, now);
    await this.#deps.events.changed(review, now);
  }
}
