// Segments (CUS-004): saved filters over a store's customers. The conditions are those of the
// contract; who satisfies them is asked of the database, which is the only place that decides it
// (infrastructure/segment-conditions.ts), for a list, a count and one customer alike.
import type { Uuid } from '@sb/core';

import type { CustomerState } from './customer.ts';

export type SegmentCondition =
  | {
      readonly field: 'totalSpent';
      readonly relation: 'at_least' | 'at_most';
      /** Minor units of the store's currency. */
      readonly value: number;
    }
  | {
      readonly field: 'ordersCount';
      readonly relation: 'at_least' | 'at_most' | 'equals';
      readonly value: number;
    }
  | {
      readonly field: 'lastOrder' | 'joined';
      readonly relation: 'within_days' | 'before_days';
      readonly value: number;
    }
  | {
      readonly field: 'location';
      readonly relation: 'is' | 'is_not';
      /** A country, or a region of one: `IR` or `IR-23`. */
      readonly value: string;
    }
  | { readonly field: 'tag'; readonly relation: 'has' | 'has_not'; readonly value: string }
  | {
      readonly field: 'marketing';
      readonly relation: 'is';
      readonly value: 'subscribed' | 'not_subscribed';
    }
  | {
      readonly field: 'account';
      readonly relation: 'is' | 'is_not';
      readonly value: Exclude<CustomerState, 'erased'>;
    };

export interface SegmentFilter {
  readonly match: 'all' | 'any';
  readonly conditions: readonly SegmentCondition[];
}

export interface Segment extends SegmentFilter {
  readonly id: Uuid;
  readonly name: string;
  readonly customersCount: number;
  readonly countedAt: Date;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const DAY_MS = 24 * 60 * 60 * 1_000;

/** Where the last `days` days begin. */
export function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/** As the contract's `SEGMENTS_MAX`; a test compares them. */
export const SEGMENTS_MAX = 200;
