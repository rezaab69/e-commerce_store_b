// Sending what was ordered (P4.9.2; commerce flows §6.2, §8; FUL-002): some or all of the units
// still to be sent, in one shipment with its tracking. The units leave the stock, and the order
// says how much of it is on its way. In the caller's open unit of work.
import {
  type AppError,
  appError,
  err,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { canFulfill, fulfillableOf, fulfillmentStatusOf } from '../domain/after-sale.ts';
import { OrderChanges, ORDER_NOT_FOUND, type OrderView } from './changes.ts';
import type { FulfillmentRecord, ManagingDependencies, OrderActor, Tracking } from './ports.ts';

const NOTHING_TO_SEND = appError('conflict', 'Nothing of this order is waiting to be sent.');

export interface UnitsOfLine {
  readonly lineId: Uuid;
  readonly quantity: number;
}

export class FulfillOrders {
  readonly #deps: ManagingDependencies;
  readonly #changes: OrderChanges;

  constructor(deps: ManagingDependencies) {
    this.#deps = deps;
    this.#changes = new OrderChanges(deps);
  }

  /** Each line at most once. */
  async fulfill(
    id: Uuid,
    { lines: sent, ...tracking }: Tracking & { readonly lines: readonly UnitsOfLine[] },
    actor: OrderActor,
  ): Promise<Result<OrderView, AppError>> {
    const locked = await this.#changes.lockSettled(id);
    if (!locked.ok) return locked;
    const whole = locked.value;
    if (!canFulfill(whole)) return err(NOTHING_TO_SEND);
    const issues = sent.flatMap(({ lineId, quantity }, index) => {
      const line = whole.lines.find((each) => each.id === lineId);
      if (line === undefined) {
        const message = 'This is not a line of the order.';
        return [{ path: `lines.${String(index)}.lineId`, code: 'unknown', message }];
      }
      const left = fulfillableOf(line);
      const message = `${String(left)} of this line can still be sent.`;
      return quantity > left
        ? [{ path: `lines.${String(index)}.quantity`, code: 'above_maximum', message }]
        : [];
    });
    if (issues.length > 0) return err(validationError(issues));

    const units = new Map(sent.map(({ lineId, quantity }) => [lineId, quantity]));
    const changed = whole.lines
      .filter((line) => units.has(line.id))
      .map((line) => ({ ...line, fulfilled: line.fulfilled + (units.get(line.id) ?? 0) }));
    const now = this.#deps.clock.now();
    const fulfillment: FulfillmentRecord = {
      ...tracking,
      id: this.#deps.ids.next(),
      status: 'shipped',
      shippedAt: now,
      updatedAt: now,
      lines: sent,
    };
    await this.#deps.orders().addFulfillment(id, fulfillment);
    await this.#deps.orders().saveUnits(changed);
    await this.#deps.stock.fulfill(
      id,
      changed
        .filter(({ isCustom }) => !isCustom)
        .map((line) => ({ variantId: line.variantId, quantity: units.get(line.id) ?? 0 })),
      actor,
    );
    const lines = whole.lines.map((line) => changed.find((each) => each.id === line.id) ?? line);
    const after = await this.#changes.change(
      { ...whole, lines, fulfillments: [...whole.fulfillments, fulfillment] },
      { fulfillmentStatus: fulfillmentStatusOf(lines) },
      actor,
      {
        type: 'fulfilled',
        data: { units: sent.reduce((count, { quantity }) => count + quantity, 0) },
      },
    );
    await this.#changes.announce('fulfilled', after.order, actor, fulfillment.id);
    return ok(await this.#changes.view(after));
  }

  /** Whatever became of the order since. The same tracking changes nothing. */
  async track(
    id: Uuid,
    fulfillmentId: Uuid,
    tracking: { readonly [K in keyof Tracking]?: string | undefined },
    actor: OrderActor,
  ): Promise<Result<OrderView, AppError>> {
    const whole = await this.#deps.orders().find(id, { lock: true });
    if (whole === null) return err(ORDER_NOT_FOUND);
    const current = whole.fulfillments.find((each) => each.id === fulfillmentId);
    if (current === undefined) return err(notFoundError('Fulfillment'));
    const {
      trackingCompany = current.trackingCompany,
      trackingNumber = current.trackingNumber,
      trackingUrl = current.trackingUrl,
    } = tracking;
    if (
      trackingCompany === current.trackingCompany &&
      trackingNumber === current.trackingNumber &&
      trackingUrl === current.trackingUrl
    ) {
      return ok(await this.#changes.view(whole));
    }
    const next = {
      ...current,
      trackingCompany,
      trackingNumber,
      trackingUrl,
      updatedAt: this.#deps.clock.now(),
    };
    await this.#deps.orders().saveTracking(next);
    const fulfillments = whole.fulfillments.map((each) => (each === current ? next : each));
    const after = await this.#changes.change({ ...whole, fulfillments }, {}, actor, {
      type: 'tracking_changed',
      data: {},
    });
    await this.#changes.announce('tracking_updated', after.order, actor, fulfillmentId);
    return ok(await this.#changes.view(after));
  }
}
