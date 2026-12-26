// Reviews in the Admin API and the Storefront API (CAT-011; API design §10.2, §10.3). Staff's
// requests run in the unit of work the tenant interceptor opened; a shopper is whoever has the token
// of the order, which is the proof that they bought what they write about. What everybody reads of a
// product's reviews is the storefront module's.
import { Controller, Headers, Inject, Ip } from '@nestjs/common';
import {
  deleteReview,
  listOrderReviews,
  listReviews,
  moderateReview,
  ORDER_TOKEN_PATTERN,
  type RouteInput,
  type RouteReplyBody,
  SHOPPER_IP_HEADER,
  writeReview,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStorefront, Endpoint } from '../../../runtime/http/endpoint.ts';
import { limitForm, shopperAddress } from '../../../runtime/http/form-limits.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { RateLimiter } from '../../../runtime/http/rate-limit.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import { RATE_LIMITER } from '../../../runtime/tokens.ts';
import { storefrontImageOf } from '../../media/index.ts';
import { type ListedReview, type ReviewableItem, Reviews } from '../application/reviews.ts';

type ReviewBody = RouteReplyBody<typeof moderateReview, 200>;
type ItemBody = RouteReplyBody<typeof writeReview, 200>;

const SORT = 'createdAt:desc';
const POSITION = z.tuple([z.coerce.date(), z.uuid()]);

/** The UUID of a TypeID the contract has checked. */
function uuidOf(kind: 'review' | 'product', id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES[kind], id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(kind));
  return decoded.value;
}

/** A token of the wrong shape names no order, as a wrong one. */
function checkToken(token: string): void {
  if (!ORDER_TOKEN_PATTERN.test(token)) throw new AppErrorException(notFoundError('Order'));
}

function reviewBody(review: ListedReview): ReviewBody {
  const { id, status, rating, title, body, authorName, suspicions, createdAt, updatedAt } = review;
  return {
    id: encodeTypeId(ID_PREFIXES.review, id),
    status,
    rating,
    title,
    body,
    authorName,
    suspicions: [...suspicions],
    product: {
      id: encodeTypeId(ID_PREFIXES.product, review.productId),
      title: review.productTitle,
    },
    order: { id: encodeTypeId(ID_PREFIXES.order, review.orderId), name: review.orderName },
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}

function itemBody({ productId, title, image, review }: ReviewableItem): ItemBody {
  return {
    productId: encodeTypeId(ID_PREFIXES.product, productId),
    title,
    image: storefrontImageOf(image),
    review:
      review === null
        ? null
        : {
            rating: review.rating,
            title: review.title,
            body: review.body,
            authorName: review.authorName,
            status: review.status,
          },
  };
}

@Controller()
export class ReviewsController {
  readonly #reviews: Reviews;

  constructor(@Inject(Reviews) reviews: Reviews) {
    this.#reviews = reviews;
  }

  @Endpoint(listReviews)
  async list(
    @ContractInput() { query }: RouteInput<typeof listReviews>,
  ): Promise<RouteReplyBody<typeof listReviews, 200>> {
    const position = orProblem(decodeCursor(query.cursor, SORT, POSITION));
    const reviews = await this.#reviews.list({
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after: position === null ? null : { at: position[0], id: position[1] as Uuid },
      limit: query.limit + 1,
      search: query.q,
      status: query.status,
      rating: query.rating,
      productId: query.productId === undefined ? undefined : uuidOf('product', query.productId),
    });
    const { data, page } = pageOf(reviews, query.limit, SORT, ({ createdAt, id }) => [
      createdAt.toISOString(),
      id,
    ]);
    return { data: data.map(reviewBody), page };
  }

  @Endpoint(moderateReview)
  async moderate(
    @ContractInput() { params, body }: RouteInput<typeof moderateReview>,
  ): Promise<ReviewBody> {
    const review = orProblem(
      await this.#reviews.moderate(uuidOf('review', params.reviewId), body.status),
    );
    noteAudit({ status: review.status, product: review.productTitle, rating: review.rating });
    return reviewBody(review);
  }

  @Endpoint(deleteReview)
  async delete(@ContractInput() { params }: RouteInput<typeof deleteReview>): Promise<void> {
    const review = orProblem(await this.#reviews.delete(uuidOf('review', params.reviewId)));
    noteAudit({
      productId: encodeTypeId(ID_PREFIXES.product, review.productId),
      rating: review.rating,
    });
  }
}

@Controller()
export class ShopperReviewsController {
  readonly #reviews: Reviews;
  readonly #units: UnitOfWork;
  readonly #limiter: RateLimiter;

  constructor(
    @Inject(Reviews) reviews: Reviews,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
  ) {
    this.#reviews = reviews;
    this.#units = units;
    this.#limiter = limiter;
  }

  @Endpoint(listOrderReviews)
  async ofOrder(
    @CurrentStorefront() { context }: StorefrontCaller,
    @ContractInput() { params }: RouteInput<typeof listOrderReviews>,
  ): Promise<RouteReplyBody<typeof listOrderReviews, 200>> {
    checkToken(params.orderToken);
    return this.#units.run(context, async () => ({
      data: orProblem(await this.#reviews.itemsOf(params.orderToken)).map(itemBody),
    }));
  }

  @Endpoint(writeReview)
  async write(
    @CurrentStorefront() caller: StorefrontCaller,
    @ContractInput() { params, body }: RouteInput<typeof writeReview>,
    @Ip() clientIp: string,
    @Headers(SHOPPER_IP_HEADER) named: string | undefined,
  ): Promise<ItemBody> {
    const { context } = caller;
    checkToken(params.orderToken);
    const ip = shopperAddress(caller, clientIp, named);
    await limitForm(this.#limiter, 'review', context.storeId, ip);
    const productId = uuidOf('product', params.productId);
    return this.#units.run(context, async () =>
      itemBody(orProblem(await this.#reviews.write(params.orderToken, productId, body))),
    );
  }
}
