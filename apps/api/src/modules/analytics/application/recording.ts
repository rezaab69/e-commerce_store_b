// What a visitor did, recorded (P6.4.1; ANL-003). A visit begins with a page and lasts until half an
// hour has passed without one, or until a campaign brings the visitor back: the order that follows is
// the campaign's. What the storefront tells of a shopper besides, such as a line added
// to a cart, counts only within a visit that has begun: a visitor who may not be counted sends no
// page view, and so nothing else of them is kept either.
import type { Uuid } from '@sb/core';

import { type Campaign, deviceOf, isBot, type Source, sourceOf } from '../domain/visits.ts';
import type { EventType, RecordingDependencies, Session } from './ports.ts';

export interface VisitEvent {
  readonly type: Exclude<EventType, 'purchase'>;
  readonly path: string;
  readonly referrer?: string | undefined;
  readonly campaign?: Campaign | undefined;
  readonly productId: Uuid | null;
  readonly cartId: Uuid | null;
}

export interface Visitor {
  readonly storeId: Uuid;
  /** The host the store is reached at. */
  readonly host: string;
  readonly ip: string;
  readonly userAgent: string;
}

interface Visit {
  readonly visitorId: string;
  readonly session: Session;
}

/** Whether the address itself says who sent the visitor, which no page of the store's own does. */
function namesSource(campaign: Campaign | undefined): boolean {
  return (campaign?.source ?? '') !== '' || campaign?.clickFrom !== undefined;
}

function isSameSource(a: Source, b: Source): boolean {
  return a.source === b.source && a.medium === b.medium && a.campaign === b.campaign;
}

/** The parameters beyond the three that every visit has. */
function utmOf({ term, content }: Campaign): Readonly<Record<string, string>> | null {
  const rest = Object.entries({ term, content }).flatMap(([name, value]) =>
    value === undefined || value === '' ? [] : [[name, value] as const],
  );
  return rest.length === 0 ? null : Object.fromEntries(rest);
}

export class RecordVisits {
  readonly #deps: RecordingDependencies;

  constructor(deps: RecordingDependencies) {
    this.#deps = deps;
  }

  /**
   * The visit the event belongs to, asked before any unit of work is open; `null` when it is not
   * to be counted.
   */
  async visitOf(
    { type, referrer, campaign }: VisitEvent,
    { storeId, host, ip, userAgent }: Visitor,
  ): Promise<Visit | null> {
    if (isBot(userAgent)) return null;
    const { clock, ids, sessions } = this.#deps;
    const visitorId = await sessions.visitor(storeId, ip, userAgent, clock.now());
    const current = await sessions.current(storeId, visitorId);
    const isPage = type === 'page_view' || type === 'product_view';
    const from = sourceOf({ referrer, campaign }, host);
    if (current !== null) {
      if (!isPage || !namesSource(campaign) || isSameSource(current, from)) {
        return { visitorId, session: current };
      }
      await sessions.end(storeId, visitorId);
    }
    if (!isPage) return null;
    const begun = { id: ids.next(), ...from };
    return { visitorId, session: await sessions.begin(storeId, visitorId, begun) };
  }

  /** In the store's open unit of work. */
  async record(
    { type, path, campaign, productId, cartId }: VisitEvent,
    { visitorId, session }: Visit,
    userAgent: string,
  ): Promise<void> {
    const { carts, clock, ids, store } = this.#deps;
    const { id: sessionId, ...source } = session;
    await store().append({
      id: ids.next(),
      type,
      sessionId,
      visitorId,
      path,
      ...source,
      utm: utmOf(campaign ?? {}),
      productId,
      cartId,
      orderId: null,
      device: deviceOf(userAgent),
      occurredAt: clock.now(),
    });
    if (cartId !== null) await carts.note(cartId, { ...source, sessionId });
  }

  /** The visitor's choice: what they do from now on belongs to no visit. */
  async forget({ storeId, ip, userAgent }: Omit<Visitor, 'host'>): Promise<void> {
    const { clock, sessions } = this.#deps;
    await sessions.end(storeId, await sessions.visitor(storeId, ip, userAgent, clock.now()));
  }
}

export interface PlacedOrder {
  readonly cartId: Uuid;
  readonly attribution: (Omit<Session, 'id'> & { readonly sessionId: Uuid }) | null;
  readonly test: boolean;
  readonly placedAt: Date;
}

/** The order at the end of a visit (P6.4.1), from `order.placed`, in the event's unit of work. */
export class RecordPurchases {
  readonly #deps: Pick<RecordingDependencies, 'ids' | 'store'>;

  constructor(deps: Pick<RecordingDependencies, 'ids' | 'store'>) {
    this.#deps = deps;
  }

  /** False for an order whose visit nobody could count, and for one paid in a sandbox. */
  async execute(
    orderId: Uuid,
    { attribution, cartId, placedAt, test }: PlacedOrder,
  ): Promise<boolean> {
    if (attribution === null || test) return false;
    const { source, medium, campaign, sessionId } = attribution;
    await this.#deps.store().append({
      id: this.#deps.ids.next(),
      type: 'purchase',
      sessionId,
      visitorId: null,
      path: '/checkout',
      source,
      medium,
      campaign,
      utm: null,
      productId: null,
      cartId,
      orderId,
      device: null,
      occurredAt: placedAt,
    });
    return true;
  }
}
