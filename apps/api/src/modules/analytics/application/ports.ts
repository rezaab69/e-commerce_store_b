// What the analytics use cases need (engineering standards §4). `AnalyticsStore` is the port of
// ADR-017: PostgreSQL now, a columnar database once there is enough to count.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { Period } from '../domain/periods.ts';
import type { Device, Source } from '../domain/visits.ts';

export type EventType =
  'page_view' | 'product_view' | 'add_to_cart' | 'checkout_started' | 'purchase';

export interface AnalyticsEvent extends Source {
  readonly id: Uuid;
  readonly type: EventType;
  readonly sessionId: Uuid;
  /** Null for a purchase, which comes from the order. */
  readonly visitorId: string | null;
  readonly path: string;
  readonly utm: Readonly<Record<string, string>> | null;
  readonly productId: Uuid | null;
  readonly cartId: Uuid | null;
  readonly orderId: Uuid | null;
  readonly device: Device | null;
  readonly occurredAt: Date;
}

/** Sessions of a day, or of several, that came at least so far. */
export interface Traffic {
  readonly sessions: number;
  readonly viewedProduct: number;
  readonly addedToCart: number;
  readonly startedCheckout: number;
  readonly purchased: number;
}

export interface SourceSessions {
  readonly source: string;
  readonly sessions: number;
}

/** Of the store of the open unit of work. */
export interface AnalyticsStore {
  append(event: AnalyticsEvent): Promise<void>;
  /** Counts the events of a day in the time zone again, in the place of what was counted before. */
  countDay(day: string, timeZone: string, now: Date): Promise<void>;
  /** By day: those that were counted and had a visit. */
  sessionsByDay(period: Period): Promise<ReadonlyMap<string, number>>;
  traffic(period: Period): Promise<Traffic>;
  /** The most sessions first. */
  sources(period: Period, limit: number): Promise<readonly SourceSessions[]>;
}

/** A visit that is under way. */
export interface Session extends Source {
  readonly id: Uuid;
}

/** The visits of the last half hour, which know no address: in Valkey, not in the database. */
export interface VisitSessions {
  /** The pseudonym of whoever has this address and browser, in this store, today. */
  visitor(storeId: Uuid, ip: string, userAgent: string, now: Date): Promise<string>;
  /** The visit under way, which then lasts on. */
  current(storeId: Uuid, visitorId: string): Promise<Session | null>;
  /** Begins a visit; answers the one that another request began at the same moment, if any. */
  begin(storeId: Uuid, visitorId: string, session: Session): Promise<Session>;
  /** The visitor wants to be counted no more. */
  end(storeId: Uuid, visitorId: string): Promise<void>;
}

export interface RecordingDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly store: () => AnalyticsStore;
  readonly sessions: VisitSessions;
  readonly carts: {
    note(cartId: Uuid, attribution: Source & { readonly sessionId: Uuid }): Promise<void>;
  };
}
