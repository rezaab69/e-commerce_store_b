import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { MediaView } from '../../media/index.ts';
import type { PlaceOrder } from '../../orders/index.ts';
import type { Moderation, ReviewStatus, ReviewText, Suspicion } from '../domain/review.ts';

export interface ReviewRecord extends ReviewText {
  readonly id: Uuid;
  readonly productId: Uuid;
  readonly orderId: Uuid;
  readonly status: ReviewStatus;
  readonly suspicions: readonly Suspicion[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface TimePosition {
  readonly at: Date;
  readonly id: Uuid;
}

export interface ReviewQuery {
  readonly after: TimePosition | null;
  readonly limit: number;
  readonly search?: string | undefined;
  readonly status?: ReviewStatus | undefined;
  readonly rating?: number | undefined;
  readonly productId?: Uuid | undefined;
}

/** What the published reviews of a product add up to. */
export interface ProductRating {
  readonly count: number;
  readonly sum: number;
}

export interface ReviewRepository {
  /** The newest first. */
  list(query: ReviewQuery): Promise<readonly ReviewRecord[]>;
  /** Locked until the unit ends. */
  find(id: Uuid): Promise<ReviewRecord | null>;
  /** Those of an order; with `lock`, locked until the unit ends. */
  ofOrder(orderId: Uuid, options: { readonly lock: boolean }): Promise<readonly ReviewRecord[]>;
  /** `false` when the order has one of the product, from a request at the same moment. */
  insert(review: ReviewRecord): Promise<boolean>;
  update(review: ReviewRecord): Promise<void>;
  delete(id: Uuid): Promise<void>;
  /** Counts the product's published reviews again, one unit at a time. */
  recount(productId: Uuid, now: Date): Promise<void>;
  ratingsOf(productIds: readonly Uuid[]): Promise<ReadonlyMap<Uuid, ProductRating>>;
  /** Notes that the order was asked for reviews; `false` when it was before. */
  noteRequest(orderId: Uuid, now: Date): Promise<boolean>;
}

export interface ReviewDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly reviews: () => ReviewRepository;
  readonly orders: {
    byToken(token: string): ReturnType<PlaceOrder['byToken']>;
    /** Orders whose last shipment left after `from` and until `to`, by its time. */
    sentBetween(from: TimePosition, to: Date, limit: number): Promise<readonly TimePosition[]>;
    names(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>>;
  };
  readonly products: {
    /** Of the live ones. */
    titles(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>>;
  };
  readonly images: (ids: readonly Uuid[]) => Promise<ReadonlyMap<Uuid, MediaView>>;
  readonly settings: () => Promise<{
    readonly requestEmails: boolean;
    readonly requestAfterDays: number;
    readonly moderation: Moderation;
  }>;
  readonly events: {
    /** What shoppers see of the product's reviews changed. */
    changed(review: Pick<ReviewRecord, 'id' | 'productId'>, now: Date): Promise<void>;
    requested(orderId: Uuid, now: Date): Promise<void>;
  };
}
