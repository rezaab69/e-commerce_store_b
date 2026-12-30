// Orders in the Admin API (P4.8.4; API design §10.2; ORD-001 to ORD-005). The tenant interceptor
// admits the caller to the store, checks the route's `orders:*` permission and opens the store's unit
// of work, in which an action and its stock, payment, timeline and event are one change. The audit
// log names the order and what was done, never the words of a note.
import { Controller, Inject } from '@nestjs/common';
import {
  archiveOrder,
  calculateOrderRefund,
  cancelOrder,
  captureOrderPayment,
  createOrderDocument,
  createOrderComment,
  fulfillOrder,
  getOrder,
  listOrderEvents,
  listOrders,
  markOrderPaid,
  rangeOf,
  recordOrderDispute,
  refundOrder,
  type RouteInput,
  type RouteReplyBody,
  unarchiveOrder,
  updateFulfillment,
  updateOrder,
  updateOrderDispute,
  voidOrderPayment,
} from '@sb/contracts';
import {
  type AppError,
  decodeTypeId,
  ID_PREFIXES,
  type IdPrefix,
  notFoundError,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { recordedActor, type StoreContext } from '../../../runtime/tenant/store-context.ts';
import { IdentityAccounts } from '../../identity/index.ts';
import { MediaAccess } from '../../media/index.ts';
import type { OrderView } from '../application/changes.ts';
import { DisputeOrders } from '../application/disputing.ts';
import { FulfillOrders } from '../application/fulfilling.ts';
import { OrderDocuments } from '../application/documents.ts';
import { ManageOrders } from '../application/managing.ts';
import type { OrderActor, TimelineEntry } from '../application/ports.ts';
import { RefundOrders } from '../application/refunding.ts';
import {
  type OrderBody,
  orderBody,
  type OrderEventBody,
  orderEventBody,
  orderImageIds,
  orderSummaryBody,
  type RefundPreviewBody,
  refundPreviewBody,
} from './order-bodies.ts';
import { ORDER_POSITION, positionOf } from './order-cursor.ts';

const TIMELINE_SORT = 'createdAt:desc';

function uuidOf(prefix: IdPrefix, id: string, entity: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(entity));
  return decoded.value;
}

const orderUuid = (id: string): Uuid => uuidOf(ID_PREFIXES.order, id, 'Order');

/** Lines by their UUIDs. Verified boundary: the contract checked the form of each identifier. */
const linesOf = <T extends { readonly lineId: string }>(lines: readonly T[]) =>
  lines.map((line) => ({ ...line, lineId: uuidOf(ID_PREFIXES.orderLine, line.lineId, 'Line') }));

function customerUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.customer, id);
  if (decoded.ok) return decoded.value;
  const issue = { path: 'customerId', code: 'invalid', message: 'This is not a customer.' };
  throw new AppErrorException(validationError([issue]));
}

const actorOf = ({ actor }: StoreContext): OrderActor => recordedActor(actor);

const dates = (range: ReturnType<typeof rangeOf<'placedAt', string>>) =>
  Object.fromEntries(Object.entries(range).map(([bound, at]) => [bound, new Date(at)]));

@Controller()
export class OrdersController {
  readonly #orders: ManageOrders;
  readonly #sending: FulfillOrders;
  readonly #refunds: RefundOrders;
  readonly #disputes: DisputeOrders;
  readonly #media: MediaAccess;
  readonly #accounts: IdentityAccounts;
  readonly #documents: OrderDocuments;

  constructor(
    @Inject(ManageOrders) orders: ManageOrders,
    @Inject(FulfillOrders) sending: FulfillOrders,
    @Inject(RefundOrders) refunds: RefundOrders,
    @Inject(DisputeOrders) disputes: DisputeOrders,
    @Inject(MediaAccess) media: MediaAccess,
    @Inject(IdentityAccounts) accounts: IdentityAccounts,
    @Inject(OrderDocuments) documents: OrderDocuments,
  ) {
    this.#orders = orders;
    this.#sending = sending;
    this.#refunds = refunds;
    this.#disputes = disputes;
    this.#media = media;
    this.#accounts = accounts;
    this.#documents = documents;
  }

  async #body(view: OrderView): Promise<OrderBody> {
    return orderBody(view, await this.#media.views(orderImageIds(view)));
  }

  async #acted(outcome: Result<OrderView, AppError>): Promise<OrderBody> {
    return this.#body(orProblem(outcome));
  }

  /** The entries with the names of the staff who caused them. */
  async #entries(entries: readonly TimelineEntry[]): Promise<readonly OrderEventBody[]> {
    const staff = entries.flatMap(({ actor }) => (actor.type === 'user' ? [actor.id] : []));
    const names = staff.length === 0 ? new Map() : await this.#accounts.byIds([...new Set(staff)]);
    return entries.map((entry) => orderEventBody(entry, names));
  }

  @Endpoint(createOrderDocument)
  async document(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { params }: RouteInput<typeof createOrderDocument>,
  ): Promise<RouteReplyBody<typeof createOrderDocument, 200>> {
    const { documentType } = params;
    const { filename, content } = orProblem(
      await this.#documents.make(storeId, orderUuid(params.orderId), documentType),
    );
    noteAudit({ document: documentType });
    return {
      filename,
      contentType: 'application/pdf',
      content: Buffer.from(content).toString('base64'),
    };
  }

  @Endpoint(listOrders)
  async list(
    @ContractInput() { query }: RouteInput<typeof listOrders>,
  ): Promise<RouteReplyBody<typeof listOrders, 200>> {
    const { direction } = query.sort;
    const sort = `placedAt:${direction}`;
    const after = positionOf(orProblem(decodeCursor(query.cursor, sort, ORDER_POSITION)));
    const orders = await this.#orders.list({
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      direction,
      after,
      search: query.q,
      status: query.status,
      financialStatus: query.financialStatus,
      fulfillmentStatus: query.fulfillmentStatus,
      tag: query.tag,
      customerId: query.customerId === undefined ? undefined : customerUuid(query.customerId),
      placedAt: dates(rangeOf(query, 'placedAt')),
    });
    const page = pageOf(orders, query.limit, sort, ({ placedAt, id }) => [
      placedAt.toISOString(),
      id,
    ]);
    return { data: page.data.map(orderSummaryBody), page: page.page };
  }

  @Endpoint(getOrder)
  async get(@ContractInput() { params }: RouteInput<typeof getOrder>): Promise<OrderBody> {
    return this.#acted(await this.#orders.get(orderUuid(params.orderId)));
  }

  @Endpoint(updateOrder)
  async update(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateOrder>,
  ): Promise<OrderBody> {
    const outcome = orProblem(
      await this.#orders.tag(orderUuid(params.orderId), expectedVersion, body.tags, actorOf(store)),
    );
    if (outcome.kind === 'conflict') versionConflict(await this.#body(outcome.current));
    return this.#body(outcome.view);
  }

  @Endpoint(cancelOrder)
  async cancel(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof cancelOrder>,
  ): Promise<OrderBody> {
    noteAudit({ reason: body.reason, restock: body.restock });
    return this.#acted(await this.#orders.cancel(orderUuid(params.orderId), body, actorOf(store)));
  }

  @Endpoint(archiveOrder)
  async archive(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof archiveOrder>,
  ): Promise<OrderBody> {
    return this.#acted(await this.#orders.archive(orderUuid(params.orderId), actorOf(store)));
  }

  @Endpoint(unarchiveOrder)
  async unarchive(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof unarchiveOrder>,
  ): Promise<OrderBody> {
    return this.#acted(await this.#orders.unarchive(orderUuid(params.orderId), actorOf(store)));
  }

  @Endpoint(markOrderPaid)
  async markPaid(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof markOrderPaid>,
  ): Promise<OrderBody> {
    return this.#acted(await this.#orders.markPaid(orderUuid(params.orderId), actorOf(store)));
  }

  @Endpoint(captureOrderPayment)
  async capture(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof captureOrderPayment>,
  ): Promise<OrderBody> {
    const id = orderUuid(params.orderId);
    return this.#acted(await this.#orders.askOfPayment(id, 'capture', actorOf(store)));
  }

  @Endpoint(voidOrderPayment)
  async giveUp(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof voidOrderPayment>,
  ): Promise<OrderBody> {
    const id = orderUuid(params.orderId);
    return this.#acted(await this.#orders.askOfPayment(id, 'void', actorOf(store)));
  }

  @Endpoint(fulfillOrder)
  async fulfill(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof fulfillOrder>,
  ): Promise<OrderBody> {
    noteAudit({ units: body.lines.reduce((count, { quantity }) => count + quantity, 0) });
    return this.#acted(
      await this.#sending.fulfill(
        orderUuid(params.orderId),
        { ...body, lines: linesOf(body.lines) },
        actorOf(store),
      ),
    );
  }

  @Endpoint(updateFulfillment)
  async track(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof updateFulfillment>,
  ): Promise<OrderBody> {
    return this.#acted(
      await this.#sending.track(
        orderUuid(params.orderId),
        uuidOf(ID_PREFIXES.fulfillment, params.fulfillmentId, 'Fulfillment'),
        body,
        actorOf(store),
      ),
    );
  }

  @Endpoint(calculateOrderRefund)
  async calculateRefund(
    @ContractInput() { params, body }: RouteInput<typeof calculateOrderRefund>,
  ): Promise<RefundPreviewBody> {
    return refundPreviewBody(
      orProblem(
        await this.#refunds.preview(orderUuid(params.orderId), {
          lines: linesOf(body.lines),
          shippingAmount: body.shippingAmount.amount,
        }),
      ),
    );
  }

  @Endpoint(refundOrder)
  async refund(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof refundOrder>,
  ): Promise<OrderBody> {
    noteAudit({ amount: body.amount.amount, method: body.method, reason: body.reason });
    return this.#acted(
      await this.#refunds.request(
        orderUuid(params.orderId),
        {
          ...body,
          lines: linesOf(body.lines),
          amount: body.amount.amount,
          shippingAmount: body.shippingAmount.amount,
        },
        actorOf(store),
      ),
    );
  }

  @Endpoint(recordOrderDispute)
  async recordDispute(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof recordOrderDispute>,
  ): Promise<OrderBody> {
    noteAudit({ amount: body.amount.amount, reason: body.reason, status: body.status });
    return this.#acted(
      await this.#disputes.record(
        orderUuid(params.orderId),
        {
          ...body,
          amount: body.amount.amount,
          respondBy: body.respondBy === null ? null : new Date(body.respondBy),
        },
        actorOf(store),
      ),
    );
  }

  @Endpoint(updateOrderDispute)
  async updateDispute(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof updateOrderDispute>,
  ): Promise<OrderBody> {
    if (body.status !== undefined) noteAudit({ status: body.status });
    const { respondBy } = body;
    return this.#acted(
      await this.#disputes.change(
        orderUuid(params.orderId),
        uuidOf(ID_PREFIXES.paymentDispute, params.disputeId, 'Dispute'),
        {
          status: body.status,
          respondBy: typeof respondBy === 'string' ? new Date(respondBy) : respondBy,
        },
        actorOf(store),
      ),
    );
  }

  @Endpoint(listOrderEvents)
  async timeline(
    @ContractInput() { params, query }: RouteInput<typeof listOrderEvents>,
  ): Promise<RouteReplyBody<typeof listOrderEvents, 200>> {
    const after = positionOf(orProblem(decodeCursor(query.cursor, TIMELINE_SORT, ORDER_POSITION)));
    const entries = orProblem(
      await this.#orders.timeline(orderUuid(params.orderId), after, query.limit + 1),
    );
    const page = pageOf(entries, query.limit, TIMELINE_SORT, ({ createdAt, id }) => [
      createdAt.toISOString(),
      id,
    ]);
    return { data: [...(await this.#entries(page.data))], page: page.page };
  }

  @Endpoint(createOrderComment)
  async comment(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof createOrderComment>,
  ): Promise<OrderEventBody> {
    const entry = orProblem(
      await this.#orders.comment(orderUuid(params.orderId), body.message, actorOf(store)),
    );
    const names =
      entry.actor.type === 'user' ? await this.#accounts.byIds([entry.actor.id]) : new Map();
    return orderEventBody(entry, names);
  }
}
