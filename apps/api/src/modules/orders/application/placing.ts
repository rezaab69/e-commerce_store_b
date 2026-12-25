// Placing an order (P4.7.2; commerce flows §4.1), for the checkout, in its open unit of work: the
// frozen draft of a cart becomes the order, numbered in its store, with a copy of everything in it.
// And an order as its shopper sees it, by the token of its status page (P4.7.6).
import {
  type AppError,
  encodeTypeId,
  err,
  ID_PREFIXES,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';
import type { TaxLineBreakdown } from '@sb/pricing';

import type {
  OrderActor,
  OrderDependencies,
  OrderDraft,
  OrderEventRecord,
  ListedOrder,
  OrderListQuery,
  OrderTaxRecord,
  PlacedOrder,
  WholeOrder,
} from './ports.ts';

export interface Placement {
  /** Chosen beforehand: the stock was committed to it. */
  readonly orderId: Uuid;
  readonly customerId: Uuid | null;
  /** `pending`: the merchant is paid later. */
  readonly paid: boolean;
  /** The payment is held, for staff to take (PAY-009). */
  readonly held?: boolean;
  /** Variants sold beyond their stock, which the merchant has to settle (commerce flows §6.2). */
  readonly oversold: readonly Uuid[];
}

export class PlaceOrder {
  readonly #deps: OrderDependencies;

  constructor(deps: OrderDependencies) {
    this.#deps = deps;
  }

  /** The order a cart became, or `null`. */
  async ofCart(cartId: Uuid): Promise<PlacedOrder | null> {
    const found = await this.#deps.orders().findByCart(cartId);
    if (found === null) return null;
    const { id, name, statusTokenHash } = found;
    return { id, name, statusToken: this.#deps.tokens.recover(id, statusTokenHash) };
  }

  /** The cart is locked by the caller and has no order. */
  async place(draft: OrderDraft, placement: Placement): Promise<PlacedOrder> {
    const now = this.#deps.clock.now();
    const { orderId: id, customerId, paid } = placement;
    const { number, name } = await this.#deps.numbers.next();
    const statusToken = this.#deps.tokens.create(id);
    const order = this.#orderOf(draft, placement, {
      number,
      name,
      statusTokenHash: this.#deps.tokens.hash(statusToken),
      placedAt: now,
    });
    await this.#deps.orders().insert(order, this.#timeline(placement));
    const actor: OrderActor =
      customerId === null ? { type: 'system', id: null } : { type: 'shopper', id: customerId };
    await this.#deps.events.record('placed', order.order, actor, now);
    if (paid) await this.#deps.events.record('paid', order.order, actor, now);
    return { id, name, statusToken };
  }

  /** A customer's orders, the newest first, each with the token of its status page (SFR-009). */
  async ofCustomer(
    customerId: Uuid,
    page: Pick<OrderListQuery, 'after' | 'limit'>,
  ): Promise<readonly { readonly order: ListedOrder; readonly statusToken: string }[]> {
    const found = await this.#deps.orders().list({ ...page, customerId, direction: 'desc' });
    return found.map((order) => ({
      order,
      statusToken: this.#deps.tokens.recover(order.id, order.statusTokenHash),
    }));
  }

  async byToken(token: string): Promise<Result<WholeOrder, AppError>> {
    const found = await this.#deps.orders().findByToken(this.#deps.tokens.hash(token));
    return found === null ? err(notFoundError('Order')) : ok(found);
  }

  #timeline({ paid, held = false, oversold }: Placement): readonly OrderEventRecord[] {
    const event = (
      type: OrderEventRecord['type'],
      data: OrderEventRecord['data'] = {},
    ): OrderEventRecord => ({
      id: this.#deps.ids.next(),
      type,
      data,
    });
    const variantIds = oversold.map((id) => encodeTypeId(ID_PREFIXES.variant, id));
    return [
      event('placed'),
      ...(paid ? [event('paid')] : held ? [event('authorized')] : []),
      ...(oversold.length > 0 ? [event('oversold', { variantIds })] : []),
    ];
  }

  #orderOf(
    draft: OrderDraft,
    { orderId, customerId, paid, held = false }: Placement,
    issued: Pick<WholeOrder['order'], 'number' | 'name' | 'statusTokenHash' | 'placedAt'>,
  ): WholeOrder {
    const { totals, taxedAt } = draft;
    const taxes: OrderTaxRecord[] = [];
    const tax = (
      { name, rate, amount }: TaxLineBreakdown,
      target: Pick<OrderTaxRecord, 'lineId' | 'shippingLineId'>,
    ): void => {
      taxes.push({
        id: this.#deps.ids.next(),
        ...target,
        title: name,
        rate,
        amount: amount.amount,
        countryCode: taxedAt?.countryCode ?? null,
        regionCode: taxedAt?.regionCode === '' ? null : (taxedAt?.regionCode ?? null),
      });
    };
    const amounts = new Map(totals.lines.map((line) => [line.id, line]));
    const lines = draft.lines.map((line, position) => {
      const priced = amounts.get(line.id);
      invariant(priced !== undefined, 'The totals price every line of the draft');
      const id = this.#deps.ids.next();
      for (const each of priced.taxLines) tax(each, { lineId: id, shippingLineId: null });
      return {
        ...line,
        isCustom: line.isCustom ?? false,
        id,
        position,
        unitPrice: priced.unitPrice.amount,
        subtotal: priced.subtotal.amount,
        discount: priced.discount.amount,
        tax: priced.tax.amount,
        total: priced.total.amount,
        fulfilled: 0,
        refunded: 0,
        removed: 0,
      };
    });
    const shipping =
      totals.shipping === null
        ? null
        : {
            id: this.#deps.ids.next(),
            title: totals.shipping.title,
            code: totals.shipping.code,
            method: draft.delivery?.method ?? 'shipping',
            instructions: draft.delivery?.instructions ?? '',
            amount: totals.shipping.amount.amount,
            discount: totals.shipping.discount.amount,
            tax: totals.shipping.tax.amount,
          };
    if (shipping !== null) {
      for (const each of totals.shipping?.taxLines ?? []) {
        tax(each, { lineId: null, shippingLineId: shipping.id });
      }
    }
    return {
      order: {
        ...issued,
        id: orderId,
        cartId: draft.cartId,
        customerId,
        email: draft.email,
        phone: draft.phone,
        currencyCode: totals.currency,
        amounts: {
          subtotal: totals.subtotal.amount,
          discountTotal: totals.discountTotal.amount,
          shippingTotal: totals.shippingTotal.amount,
          taxTotal: totals.taxTotal.amount,
          total: totals.total.amount,
        },
        taxesIncluded: totals.taxesIncluded,
        financialStatus: paid ? 'paid' : held ? 'authorized' : 'pending',
        fulfillmentStatus: draft.lines.some(({ requiresShipping }) => requiresShipping)
          ? 'unfulfilled'
          : 'not_required',
        status: 'open',
        shippingAddress: draft.shippingAddress,
        billingAddress: draft.billingAddress,
        note: draft.note,
        attributes: draft.attributes,
        // A payment that began before orders had one is of a draft without it.
        attribution: draft.attribution ?? null,
        test: draft.test,
        locale: draft.locale,
        calculationVersion: totals.calculationVersion,
        payment: draft.payment,
        refunded: 0,
        tags: [],
        cancelledAt: null,
        cancelReason: null,
        paymentAction: null,
        version: 1,
        updatedAt: issued.placedAt,
      },
      lines,
      shipping,
      taxes,
      discounts: totals.discounts.map(({ id, code, title, kind, target, amount }) => ({
        id: this.#deps.ids.next(),
        // Verified boundary: the pricing input carries the discount's own identifier.
        discountId: id as Uuid,
        code,
        title,
        kind,
        target,
        amount: amount.amount,
      })),
      fulfillments: [],
      refunds: [],
    };
  }
}
