// Draft orders (ORD-008; P6.7.3; commerce flows §4.3): what staff put together for a customer, as a
// cart they fill (`PreparedCarts`) with a number, a message and a list of its own. The customer pays
// it at the store's checkout by its link; or staff complete it, for what is paid elsewhere. Both make
// an order as any cart does. In the store's open unit of work, which rolls back when one is refused.
import {
  type AppError,
  appError,
  type Clock,
  err,
  type IdGenerator,
  money,
  type Money,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type {
  CartView,
  PreparedCartLinks,
  PreparedCarts,
  PreparedInput,
} from '../../cart/index.ts';
import type { CustomerNames } from '../../customers/index.ts';
import type { ManageOrders } from '../../orders/index.ts';
import type { GetCheckoutSettings } from '../../tenancy/index.ts';
import type { CompleteCheckout } from './completing.ts';
import { draftOf } from './draft.ts';
import type {
  DraftOrderRecord,
  DraftOrderRepository,
  DraftStatus,
  DraftOrderQuery,
} from './ports.ts';

/** What tells an audit entry or a message which draft it is. */
export const draftName = (number: number): string => `#D${String(number)}`;

export const draftStatus = ({
  orderId,
  sentAt,
}: Pick<DraftOrderRecord, 'orderId' | 'sentAt'>): DraftStatus => {
  if (orderId !== null) return 'completed';
  return sentAt === null ? 'open' : 'sent';
};

export interface DraftOrderView {
  readonly draft: DraftOrderRecord;
  readonly cart: CartView;
  /** Of the link; `null` once there is nothing left to pay. */
  readonly token: string | null;
}

export type DraftOrderUpdate =
  | { readonly kind: 'updated'; readonly view: DraftOrderView }
  /** It changed since the version the caller read. */
  | { readonly kind: 'conflict'; readonly current: DraftOrderView };

export interface DraftOrderDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly drafts: () => DraftOrderRepository;
  readonly carts: Pick<PreparedCarts, 'create' | 'delete' | 'replace' | 'view'>;
  readonly links: Pick<PreparedCartLinks, 'openingToken'>;
  readonly customers: Pick<CustomerNames, 'of'>;
  readonly numbers: { nextDraft(): Promise<number> };
  readonly completion: Pick<CompleteCheckout, 'place'>;
  readonly orders: Pick<ManageOrders, 'markPaid'>;
  readonly settings: Pick<GetCheckoutSettings, 'execute'>;
  readonly events: {
    sent(draft: Pick<DraftOrderRecord, 'id' | 'cartId'>, by: Uuid | null, at: Date): Promise<void>;
  };
}

const NOT_FOUND = notFoundError('Draft order');
const COMPLETED = appError('conflict', 'This draft is an order already.', {
  meta: { reason: 'completed' },
});
const BEING_PAID = appError('conflict', 'The customer is paying for this order right now.', {
  meta: { reason: 'being_paid' },
});

const required = (path: string, message: string): AppError =>
  validationError([{ path, code: 'required', message }]);

export class DraftOrders {
  readonly #deps: DraftOrderDependencies;

  constructor(deps: DraftOrderDependencies) {
    this.#deps = deps;
  }

  list(query: DraftOrderQuery): Promise<readonly DraftOrderRecord[]> {
    return this.#deps.drafts().list(query);
  }

  async get(id: Uuid): Promise<Result<DraftOrderView, AppError>> {
    const draft = await this.#deps.drafts().find(id, { lock: false });
    return draft === null ? err(NOT_FOUND) : this.#view(draft);
  }

  async create(input: PreparedInput, by: Uuid | null): Promise<Result<DraftOrderView, AppError>> {
    const name = await this.#nameOf(input);
    if (!name.ok) return name;
    const cart = await this.#deps.carts.create(input);
    if (!cart.ok) return cart;
    const now = this.#deps.clock.now();
    const draft: DraftOrderRecord = {
      ...summaryOf(cart.value),
      id: this.#deps.ids.next(),
      number: await this.#deps.numbers.nextDraft(),
      customerName: name.value,
      message: '',
      sentAt: null,
      orderId: null,
      createdBy: by,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await this.#deps.drafts().insert(draft);
    return this.#view(draft);
  }

  async replace(
    id: Uuid,
    expectedVersion: number,
    input: PreparedInput,
  ): Promise<Result<DraftOrderUpdate, AppError>> {
    const draft = await this.#deps.drafts().find(id, { lock: true });
    if (draft === null) return err(NOT_FOUND);
    if (draft.version !== expectedVersion) {
      const current = await this.#view(draft);
      return current.ok ? ok({ kind: 'conflict', current: current.value }) : current;
    }
    const name = await this.#nameOf(input);
    if (!name.ok) return name;
    const cart = await this.#deps.carts.replace(draft.cartId, input);
    if (!cart.ok) return cart;
    const view = await this.#saved(draft, {
      ...summaryOf(cart.value),
      customerName: name.value,
    });
    return view.ok ? ok({ kind: 'updated', view: view.value }) : view;
  }

  /** The draft goes with its cart, and so does the link; what became an order stays. */
  async delete(id: Uuid): Promise<Result<DraftOrderRecord, AppError>> {
    const draft = await this.#deps.drafts().find(id, { lock: true });
    if (draft === null) return err(NOT_FOUND);
    const deleted = await this.#deps.carts.delete(draft.cartId);
    return deleted.ok ? ok(draft) : deleted;
  }

  /** Emails the link; the notifications follow the event. */
  async send(
    id: Uuid,
    message: string,
    by: Uuid | null,
  ): Promise<Result<DraftOrderView, AppError>> {
    const draft = await this.#deps.drafts().find(id, { lock: true });
    if (draft === null) return err(NOT_FOUND);
    if (draft.orderId !== null) return err(COMPLETED);
    if (draft.email === '') return err(required('email', 'Enter the email address to send it to.'));
    const now = this.#deps.clock.now();
    await this.#deps.events.sent(draft, by, now);
    return this.#saved(draft, { message, sentAt: now });
  }

  /** An order of what is paid outside the platform, now or later. */
  async complete(
    id: Uuid,
    { paid, paymentName }: { readonly paid: boolean; readonly paymentName: string },
    { by, locale }: { readonly by: Uuid | null; readonly locale: string },
  ): Promise<Result<DraftOrderView, AppError>> {
    const { carts, completion, drafts, orders, settings } = this.#deps;
    const draft = await drafts().find(id, { lock: true });
    if (draft === null) return err(NOT_FOUND);
    const view = await carts.view(draft.cartId, { lock: true });
    if (!view.ok) return view;
    const { cart, totals } = view.value;
    if (cart.status === 'completed') return err(COMPLETED);
    if (cart.status === 'locked') return err(BEING_PAID);
    const asked = await settings.execute();
    const made = draftOf(
      view.value,
      // What the store asks of shoppers, staff may leave out.
      { ...asked, phone: 'optional', company: 'optional', termsRequired: false },
      { termsAccepted: true, expectedTotal: null },
      { locale, method: null },
    );
    if (!made.ok) return made;
    const isFree = totals.total.amount === 0;
    const placed = await completion.place(
      {
        ...made.value,
        payment: isFree ? null : { provider: 'manual', name: paymentName, instructions: '' },
      },
      { customerId: cart.customerId, acceptsMarketing: false },
      { paid: isFree, payment: null },
    );
    if (!placed.ok) return placed;
    if (paid && !isFree) {
      const marked = await orders.markPaid(
        placed.value.id,
        by === null ? { type: 'system', id: null } : { type: 'user', id: by },
      );
      if (!marked.ok) return marked;
    }
    // `place` has written which order it became.
    return this.get(id);
  }

  async #saved(
    draft: DraftOrderRecord,
    changes: Partial<DraftOrderRecord>,
  ): Promise<Result<DraftOrderView, AppError>> {
    const next = {
      ...draft,
      ...changes,
      version: draft.version + 1,
      updatedAt: this.#deps.clock.now(),
    };
    await this.#deps.drafts().update(next);
    return this.#view(next);
  }

  async #view(draft: DraftOrderRecord): Promise<Result<DraftOrderView, AppError>> {
    const cart = await this.#deps.carts.view(draft.cartId);
    if (!cart.ok) return cart;
    const token =
      draft.orderId === null ? await this.#deps.links.openingToken(cart.value.cart) : null;
    return ok({ draft, cart: cart.value, token });
  }

  /** Whom the list shows; a customer the store does not have is refused. */
  async #nameOf(input: PreparedInput): Promise<Result<string, AppError>> {
    const address = input.shippingAddress ?? input.billingAddress;
    const written = address === null ? '' : `${address.firstName} ${address.lastName}`.trim();
    if (input.customerId === null) return ok(written);
    const name = (await this.#deps.customers.of([input.customerId])).get(input.customerId);
    if (name === undefined) {
      return err(
        validationError([
          { path: 'customerId', code: 'not_found', message: 'This customer does not exist.' },
        ]),
      );
    }
    return ok(written === '' ? name : written);
  }
}

function summaryOf({ cart, lines, totals }: CartView) {
  return {
    cartId: cart.id,
    email: cart.email ?? '',
    totalAmount: totals.total.amount,
    itemCount: lines.reduce((units, { line }) => units + line.quantity, 0),
  };
}

/** The email with a draft's link, for the notifications module, in the worker. */
export interface DraftInvoice {
  readonly cartId: Uuid;
  readonly token: string;
  readonly name: string;
  readonly message: string;
  readonly total: Money;
  readonly lines: readonly {
    readonly title: string;
    readonly variantTitle: string;
    readonly quantity: number;
    readonly total: Money;
  }[];
}

export class DraftInvoices {
  readonly #drafts: () => Pick<DraftOrderRepository, 'findByCart'>;
  readonly #links: Pick<PreparedCartLinks, 'summaryOf'>;

  constructor(
    drafts: () => Pick<DraftOrderRepository, 'findByCart'>,
    links: Pick<PreparedCartLinks, 'summaryOf'>,
  ) {
    this.#drafts = drafts;
    this.#links = links;
  }

  /** `null` once there is nothing left to pay, or the draft is gone. */
  async invoiceOf(cartId: Uuid): Promise<DraftInvoice | null> {
    const draft = await this.#drafts().findByCart(cartId);
    if (draft?.orderId !== null) return null;
    const cart = await this.#links.summaryOf(cartId);
    if (cart === null) return null;
    const { currency, lines, token } = cart;
    return {
      cartId,
      token,
      name: draftName(draft.number),
      message: draft.message,
      total: money(draft.totalAmount, currency),
      lines,
    };
  }

  /** Whom it is sent to; `null` when it needs no email any more. */
  async recipientOf(cartId: Uuid): Promise<string | null> {
    const draft = await this.#drafts().findByCart(cartId);
    return draft?.orderId !== null || draft.email === '' ? null : draft.email;
  }
}
