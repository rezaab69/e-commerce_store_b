// Giving money back (P4.9.3; commerce flows §8; PAY-004). `packages/pricing` says what units and
// shipping come to; staff may give another amount, up to what was received and not given back.
//
// Money the payment's provider returns takes two steps. The request locks the order, checks the
// amount and records a pending refund, with an event in the same transaction. The worker then asks
// the provider with no transaction open (`MakeRefunds`), and the answer settles the refund: only
// then do the order's amounts, statuses, units and stock change. One refund of an order is pending
// at a time, so the next is checked against what this one leaves. Money staff return themselves is
// settled at once.
import {
  type AppError,
  appError,
  type CurrencyCode,
  err,
  type Money,
  money,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';
import { addMoney, calculateRefund, type RefundBreakdown, type RefundError } from '@sb/pricing';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { PaymentSessions, PaymentStanding, RefundOutcome } from '../../payments/index.ts';
import { canRefund, fulfillmentStatusOf, refundedUnits } from '../domain/after-sale.ts';
import { OrderChanges, ORDER_NOT_FOUND, type OrderView } from './changes.ts';
import type { UnitsOfLine } from './fulfilling.ts';
import type {
  ManagingDependencies,
  OrderActor,
  RefundReason,
  RefundRecord,
  WholeOrder,
} from './ports.ts';

const NOTHING_TO_REFUND = appError('conflict', 'The order holds no money that can be given back.');

const PROVIDER_CANNOT: Readonly<Record<NonNullable<PaymentStanding['reason']>, string>> = {
  manual_payment: 'The payment was not made through a provider.',
  not_offered: 'The provider gives no money back for the platform.',
  window_closed: 'The provider gives nothing back so long after the payment.',
  already_refunded: 'The provider gives money back only once for a payment.',
};

/** Amounts in minor units of the order's currency. */
export interface RefundSelection {
  readonly lines: readonly UnitsOfLine[];
  readonly shippingAmount: number;
}

export interface RefundRequest {
  readonly lines: readonly (UnitsOfLine & { readonly restock: boolean })[];
  readonly shippingAmount: number;
  readonly amount: number;
  readonly method: RefundRecord['method'];
  readonly reason: RefundReason;
  readonly note: string;
}

export interface RefundPreview {
  readonly breakdown: RefundBreakdown;
  readonly provider: Pick<PaymentStanding, 'refunds' | 'reason'>;
}

/** Verified boundary: an order is written in its store's currency, which the platform knows. */
const currencyOf = ({ order }: WholeOrder) => order.currencyCode as CurrencyCode;

function issueOf(error: RefundError): AppError {
  const one = (path: string, code: string, message: string) =>
    validationError([{ path, code, message }]);
  switch (error.code) {
    case 'unknown_line':
      return one(
        `lines.${String(error.index)}.lineId`,
        'unknown',
        'This is not a line of the order.',
      );
    case 'duplicate_line':
      return one(`lines.${String(error.index)}.lineId`, 'duplicate', 'This line is there twice.');
    case 'invalid_quantity':
      return one(
        `lines.${String(error.index)}.quantity`,
        'above_maximum',
        'So many units of this line are not left to refund.',
      );
    case 'invalid_shipping_amount':
      return one(
        'shippingAmount',
        'above_maximum',
        'This is more than was paid for the shipping and not given back.',
      );
  }
}

function breakdownOf(
  whole: WholeOrder,
  { lines, shippingAmount }: RefundSelection,
  captured: Money,
): Result<RefundBreakdown, AppError> {
  const currency = currencyOf(whole);
  const inMoney = (amount: number) => money(amount, currency);
  const { order, shipping } = whole;
  const result = calculateRefund({
    currency,
    taxesIncluded: order.taxesIncluded,
    lines: whole.lines.map((line) => ({
      id: line.id,
      quantity: line.quantity,
      refundedQuantity: line.refunded,
      subtotal: inMoney(line.subtotal),
      discount: inMoney(line.discount),
      tax: inMoney(line.tax),
    })),
    shipping: shipping && {
      amount: inMoney(shipping.amount),
      discount: inMoney(shipping.discount),
      tax: inMoney(shipping.tax),
    },
    refundedShipping: whole.refunds
      .filter(({ status }) => status === 'succeeded')
      .map((refund) => inMoney(refund.shippingAmount))
      .reduce(addMoney, inMoney(0)),
    captured,
    refunded: inMoney(order.refunded),
    selected: lines,
    shippingAmount: inMoney(shippingAmount),
  });
  return result.ok ? result : err(issueOf(result.error));
}

export class RefundOrders {
  readonly #deps: ManagingDependencies;
  readonly #changes: OrderChanges;

  constructor(deps: ManagingDependencies) {
    this.#deps = deps;
    this.#changes = new OrderChanges(deps);
  }

  /** What a refund would come to, and who can make it. Changes nothing. */
  async preview(id: Uuid, selection: RefundSelection): Promise<Result<RefundPreview, AppError>> {
    const whole = await this.#deps.orders().find(id, { lock: false });
    if (whole === null) return err(ORDER_NOT_FOUND);
    const standing = await this.#refundable(whole);
    if (!standing.ok) return standing;
    const breakdown = breakdownOf(whole, selection, standing.value.captured);
    if (!breakdown.ok) return breakdown;
    const { refunds, reason } = standing.value;
    return ok({ breakdown: breakdown.value, provider: { refunds, reason } });
  }

  async request(
    id: Uuid,
    request: RefundRequest,
    actor: OrderActor,
  ): Promise<Result<OrderView, AppError>> {
    const locked = await this.#changes.lockSettled(id);
    if (!locked.ok) return locked;
    const whole = locked.value;
    const standing = await this.#refundable(whole);
    if (!standing.ok) return standing;
    const { captured, refunds, reason } = standing.value;
    const breakdown = breakdownOf(whole, request, captured);
    if (!breakdown.ok) return breakdown;
    const refused = this.#refusalOf(request, breakdown.value.maximum);
    if (refused !== null) return err(refused);
    if (request.method === 'provider') {
      if (reason !== null) {
        return err(appError('conflict', PROVIDER_CANNOT[reason], { meta: { reason } }));
      }
      if (refunds === 'whole' && request.amount !== captured.amount) {
        const message = 'The provider gives back only the whole payment at once.';
        return err(validationError([{ path: 'amount', code: 'whole_only', message }]));
      }
    }

    const now = this.#deps.clock.now();
    const refundId = this.#deps.ids.next();
    const amount = money(request.amount, currencyOf(whole));
    const pending: RefundRecord = {
      id: refundId,
      status: 'pending',
      method: request.method,
      amount: request.amount,
      shippingAmount: request.shippingAmount,
      reason: request.reason,
      note: request.note,
      errorCode: null,
      transactionId: null,
      createdBy: actor.type === 'user' ? actor.id : null,
      createdAt: now,
      settledAt: null,
      lines: request.lines.map(({ lineId, quantity, restock }) => ({
        lineId,
        quantity,
        amount: breakdown.value.lines.find((line) => line.id === lineId)?.total.amount ?? 0,
        restock,
      })),
    };
    if (request.method === 'provider') {
      await this.#deps.orders().addRefund(id, pending);
      const after = await this.#changes.change(
        { ...whole, refunds: [...whole.refunds, pending] },
        {},
        actor,
        null,
      );
      await this.#changes.announce('refund_requested', after.order, actor, refundId);
      return ok(await this.#changes.view(after));
    }
    const transactionId = await this.#deps.payments.returned(id, { id: refundId, amount });
    const settled: RefundRecord = {
      ...pending,
      status: 'succeeded',
      transactionId,
      settledAt: now,
    };
    await this.#deps.orders().addRefund(id, settled);
    const after = { ...whole, refunds: [...whole.refunds, settled] };
    return ok(await this.#changes.view(await this.#given(after, settled, captured, actor)));
  }

  /** What a refund is of while the provider has still to answer, its order locked; else `null`. */
  async due(id: Uuid, refundId: Uuid): Promise<Money | null> {
    const whole = await this.#deps.orders().find(id, { lock: true });
    const refund = whole?.refunds.find((each) => each.id === refundId);
    return whole === null || refund?.status !== 'pending'
      ? null
      : money(refund.amount, currencyOf(whole));
  }

  /** The payment to give back from. */
  async paymentOf(id: Uuid): Promise<Uuid | null> {
    const whole = await this.#deps.orders().find(id, { lock: false });
    if (whole === null) return null;
    return (await this.#deps.payments.standing(id, currencyOf(whole))).sessionId;
  }

  /** The provider's answer to a refund that is due. */
  async settle(
    id: Uuid,
    refundId: Uuid,
    { transactionId, errorCode }: RefundOutcome,
  ): Promise<void> {
    const whole = await this.#deps.orders().find(id, { lock: true });
    const pending = whole?.refunds.find((each) => each.id === refundId);
    if (whole === null || pending?.status !== 'pending') return;
    const settled: RefundRecord = {
      ...pending,
      status: errorCode === null ? 'succeeded' : 'failed',
      errorCode,
      transactionId,
      settledAt: this.#deps.clock.now(),
    };
    await this.#deps.orders().settleRefund(settled);
    const actor: OrderActor =
      pending.createdBy === null
        ? { type: 'system', id: null }
        : { type: 'user', id: pending.createdBy };
    const refunds = whole.refunds.map((each) => (each === pending ? settled : each));
    if (errorCode === null) {
      const { captured } = await this.#deps.payments.standing(id, currencyOf(whole));
      await this.#given({ ...whole, refunds }, settled, captured, actor);
      return;
    }
    const after = await this.#changes.change({ ...whole, refunds }, {}, actor, {
      type: 'refund_failed',
      data: { amount: { amount: settled.amount, currency: whole.order.currencyCode } },
    });
    await this.#changes.announce('updated', after.order, actor);
  }

  /** The money is given back: what that makes of the order, its units and the stock. */
  async #given(
    whole: WholeOrder,
    refund: RefundRecord,
    captured: Money,
    actor: OrderActor,
  ): Promise<WholeOrder> {
    const { order } = whole;
    const units = refund.lines.flatMap(({ lineId, quantity, restock }) => {
      const line = whole.lines.find(({ id }) => id === lineId);
      return line === undefined
        ? []
        : [{ line, quantity, restock, ...refundedUnits(line, quantity) }];
    });
    const changed = units.map(({ line, quantity, removed }) => ({
      ...line,
      refunded: line.refunded + quantity,
      removed: line.removed + removed,
    }));
    await this.#deps.orders().saveUnits(changed);
    for (const restock of [true, false]) {
      const removed = units
        .filter((each) => each.restock === restock && each.removed > 0 && !each.line.isCustom)
        .map((each) => ({ variantId: each.line.variantId, quantity: each.removed }));
      if (removed.length > 0) {
        await this.#deps.stock.releaseUnits(order.id, removed, { restock, actor });
      }
    }
    const returned = units
      .filter((each) => each.restock && each.returned > 0 && !each.line.isCustom)
      .map((each) => ({ variantId: each.line.variantId, quantity: each.returned }));
    if (returned.length > 0) await this.#deps.stock.restock(order.id, returned, actor);

    const lines = whole.lines.map((line) => changed.find(({ id }) => id === line.id) ?? line);
    const currency = currencyOf(whole);
    const refunded = addMoney(money(order.refunded, currency), money(refund.amount, currency));
    const after = await this.#changes.change(
      { ...whole, lines },
      {
        refunded: refunded.amount,
        financialStatus: refunded.amount < captured.amount ? 'partially_refunded' : 'refunded',
        // What a cancelled order was to send is over, whatever is given back for it.
        fulfillmentStatus:
          order.status === 'cancelled' ? order.fulfillmentStatus : fulfillmentStatusOf(lines),
      },
      actor,
      {
        type: 'refunded',
        data: { amount: { amount: refund.amount, currency }, refundMethod: refund.method },
        message: refund.note === '' ? null : refund.note,
      },
    );
    await this.#changes.announce('refunded', after.order, actor, refund.id);
    return after;
  }

  async #refundable(whole: WholeOrder): Promise<Result<PaymentStanding, AppError>> {
    const { order } = whole;
    const standing = await this.#deps.payments.standing(order.id, currencyOf(whole));
    const amounts = { captured: standing.captured.amount, refunded: order.refunded };
    return canRefund(order, amounts) ? ok(standing) : err(NOTHING_TO_REFUND);
  }

  #refusalOf({ amount, shippingAmount }: RefundRequest, maximum: Money): AppError | null {
    const one = (path: string, code: string, message: string) =>
      validationError([{ path, code, message }]);
    if (amount < 1) return one('amount', 'below_minimum', 'Give an amount to refund.');
    if (amount > maximum.amount) {
      return one('amount', 'above_maximum', 'This is more than is left to refund.');
    }
    return shippingAmount > amount
      ? one('shippingAmount', 'above_amount', 'This is more than the whole refund.')
      : null;
  }
}

interface Units {
  run<T>(context: StoreContext, fn: () => Promise<T>): Promise<T>;
}

/** The worker's half: a refund that is due goes to the provider. */
export class MakeRefunds {
  readonly #refunds: RefundOrders;
  readonly #payments: Pick<PaymentSessions, 'refund'>;
  readonly #units: Units;

  constructor(refunds: RefundOrders, payments: Pick<PaymentSessions, 'refund'>, units: Units) {
    this.#refunds = refunds;
    this.#payments = payments;
    this.#units = units;
  }

  /** An error is no outcome: the refund is still due, and is to be tried again. */
  async make(
    context: StoreContext,
    { orderId, refundId }: { readonly orderId: Uuid; readonly refundId: Uuid },
  ): Promise<Result<null, AppError>> {
    const found = await this.#units.run(context, async () => {
      const amount = await this.#refunds.due(orderId, refundId);
      const sessionId = amount === null ? null : await this.#refunds.paymentOf(orderId);
      return amount === null || sessionId === null ? null : { amount, sessionId };
    });
    // Settled by an earlier run of the job.
    if (found === null) return ok(null);
    return this.#payments.refund(
      context,
      found.sessionId,
      { id: refundId, amount: found.amount },
      {
        isDue: async () => (await this.#refunds.due(orderId, refundId)) !== null,
        settle: (outcome) => this.#refunds.settle(orderId, refundId, outcome),
      },
    );
  }
}
