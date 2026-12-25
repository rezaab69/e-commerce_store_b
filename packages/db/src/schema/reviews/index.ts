// Tables of the reviews module (data model §9; CAT-011): what shoppers wrote about products they
// bought, what each product's published reviews add up to, and which orders were asked for one.
// Timestamps have no database default: the writer sets them.
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';
import { products } from '../catalog/index.ts';
import { orders } from '../orders/index.ts';

export const REVIEW_STATUS_VALUES = ['pending', 'published', 'rejected'] as const;

export const reviews = tenantTable(
  'reviews',
  {
    productId: uuid().notNull(),
    /** The purchase: a review without one cannot be. */
    orderId: uuid().notNull(),
    status: text({ enum: REVIEW_STATUS_VALUES }).notNull(),
    rating: smallint().notNull(),
    /** Plain text, all three. */
    title: text().notNull(),
    body: text().notNull(),
    authorName: text().notNull(),
    /** What in it asked for a look by staff. */
    suspicions: text().array().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'reviews_product_fk',
      columns: [table.storeId, table.productId],
      foreignColumns: [products.storeId, products.id],
    }),
    foreignKey({
      name: 'reviews_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    unique('reviews_store_id_order_id_product_id_key').on(
      table.storeId,
      table.orderId,
      table.productId,
    ),
    index('reviews_store_id_created_at_idx').on(table.storeId, table.createdAt, table.id),
    index('reviews_store_id_product_id_status_created_at_idx').on(
      table.storeId,
      table.productId,
      table.status,
      table.createdAt,
      table.id,
    ),
    check('reviews_status_check', sql`status in ('pending', 'published', 'rejected')`),
    check('reviews_rating_check', sql`rating between 1 and 5`),
  ],
);

/** What the published reviews of a product add up to, written in the unit that changes one. */
export const productRatings = tenantTable(
  'product_ratings',
  {
    productId: uuid().notNull(),
    reviewsCount: integer().notNull(),
    ratingSum: integer().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'product_ratings_product_fk',
      columns: [table.storeId, table.productId],
      foreignColumns: [products.storeId, products.id],
    }),
    unique('product_ratings_store_id_product_id_key').on(table.storeId, table.productId),
    check('product_ratings_check', sql`reviews_count >= 0 and rating_sum >= reviews_count`),
  ],
);

/** The orders whose shopper was asked for reviews, or was found not to be: each once. */
export const reviewRequests = tenantTable(
  'review_requests',
  {
    orderId: uuid().notNull(),
    requestedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'review_requests_order_fk',
      columns: [table.storeId, table.orderId],
      foreignColumns: [orders.storeId, orders.id],
    }),
    unique('review_requests_store_id_order_id_key').on(table.storeId, table.orderId),
  ],
);
