// A review of a product by somebody who bought it (CAT-011): what of an order can be reviewed, and
// what in a text asks for a look before others see it.
import type { Uuid } from '@sb/core';

/** The same lists as the contract's (`@sb/contracts` reviews). */
export type ReviewStatus = 'pending' | 'published' | 'rejected';
export type Suspicion = 'link' | 'shouting' | 'repeated';
export type Moderation = 'all' | 'suspicious';

export interface ReviewText {
  readonly rating: number;
  readonly title: string;
  readonly body: string;
  readonly authorName: string;
}

interface PurchasedLine {
  readonly productId: Uuid;
  readonly quantity: number;
  readonly fulfilled: number;
  readonly refunded: number;
  readonly requiresShipping: boolean;
  readonly isCustom: boolean;
}

interface Purchase<L extends PurchasedLine> {
  readonly order: {
    readonly status: 'open' | 'archived' | 'cancelled';
    readonly financialStatus: string;
    readonly test: boolean;
  };
  readonly lines: readonly L[];
}

/**
 * The lines whose product reached the shopper and stayed with them, each product once. A test order
 * costs nothing and an order that was cancelled or paid back is no purchase: neither can praise or
 * harm a product.
 */
export function reviewableLines<L extends PurchasedLine>({
  order,
  lines,
}: Purchase<L>): readonly L[] {
  if (order.test || order.status === 'cancelled' || order.financialStatus === 'refunded') {
    return [];
  }
  const isPaid = ['paid', 'partially_refunded'].includes(order.financialStatus);
  const products = new Map<Uuid, L>();
  for (const line of lines) {
    const arrived = line.requiresShipping ? line.fulfilled > 0 : isPaid;
    if (line.isCustom || !arrived || line.refunded >= line.quantity) continue;
    if (!products.has(line.productId)) products.set(line.productId, line);
  }
  return [...products.values()];
}

/** An address of the web, written in full or as people shorten one. */
const LINK =
  /(?:https?:\/\/|www\.)\S|\b[\p{L}\d-]{2,}\.(?:com|net|org|info|shop|store|online|site|xyz|top|biz|io|ru|cn|ir)\b/iu;
/** Ten of one character, or a word five times in a row. */
const REPEATED = /(\S)\1{9,}|(?:^|\s)(\S+)(?:\s+\2){4,}(?=\s|$)/iu;
const SHOUTED_LETTERS_MIN = 20;
const SHOUTED_SHARE = 0.7;

/** What about a text asks for a look; none for the text of nearly every shopper. */
export function suspicionsOf({
  title,
  body,
  authorName,
}: Omit<ReviewText, 'rating'>): readonly Suspicion[] {
  const text = [title, body, authorName].join('\n');
  const letters = [...text.matchAll(/\p{L}/gu)].length;
  const capitals = [...text.matchAll(/\p{Lu}/gu)].length;
  return [
    ...(LINK.test(text) ? (['link'] as const) : []),
    ...(letters >= SHOUTED_LETTERS_MIN && capitals / letters >= SHOUTED_SHARE
      ? (['shouting'] as const)
      : []),
    ...(REPEATED.test(text) ? (['repeated'] as const) : []),
  ];
}

export function statusOf(moderation: Moderation, suspicions: readonly Suspicion[]): ReviewStatus {
  return moderation === 'suspicious' && suspicions.length === 0 ? 'published' : 'pending';
}
