// Draft orders in the Admin API (ORD-008; API design §10.2). The tenant interceptor has admitted the
// caller, checked the route's permission and opened the store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import {
  completeDraftOrder,
  createDraftOrder,
  deleteDraftOrder,
  getDraftOrder,
  listDraftOrders,
  replaceDraftOrder,
  type RouteInput,
  type RouteReplyBody,
  sendDraftOrder,
} from '@sb/contracts';
import {
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  invariant,
  notFoundError,
  type Uuid,
} from '@sb/core';
import { z } from 'zod';

import type { ApiEnv } from '../../../env.ts';
import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { API_ENV } from '../../../runtime/tokens.ts';
import {
  cartBody,
  type CartView,
  imageIdsOf,
  type PreparedInput,
  type PreparedLine,
} from '../../cart/index.ts';
import { DomainDirectory } from '../../domains/index.ts';
import { MediaAccess, type MediaView } from '../../media/index.ts';
import { OrderLookups } from '../../orders/index.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import {
  draftName,
  DraftOrders,
  draftStatus,
  type DraftOrderView,
} from '../application/draft-orders.ts';
import type { DraftOrderRecord } from '../application/ports.ts';

type DraftBody = RouteReplyBody<typeof getDraftOrder, 200>;
type SummaryBody = RouteReplyBody<typeof listDraftOrders, 200>['data'][number];
type InputBody = RouteInput<typeof createDraftOrder>['body'];

const SORT = '-createdAt';
const POSITION = z.tuple([z.coerce.date(), z.uuid()]);

function uuidOf(prefix: 'dord' | 'cus' | 'var', id: string, what: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(what));
  return decoded.value;
}

const draftUuid = (id: string) => uuidOf(ID_PREFIXES.draftOrder, id, 'Draft order');
const userOf = ({ actor }: StoreContext): Uuid | null =>
  actor.kind === 'user' ? actor.userId : null;

function lineOf(line: InputBody['lines'][number]): PreparedLine {
  const { price, quantity, requiresShipping, taxable, title, variantId } = line;
  if (variantId !== null) {
    return {
      variantId: uuidOf(ID_PREFIXES.variant, variantId, 'Variant'),
      quantity,
      priceAmount: price?.amount ?? null,
    };
  }
  invariant(title !== null && price !== null, 'The contract asks an own item for both');
  return { variantId, title, quantity, priceAmount: price.amount, requiresShipping, taxable };
}

function inputOf(body: InputBody, currencyCode: string): PreparedInput {
  return {
    currencyCode,
    customerId:
      body.customerId === null ? null : uuidOf(ID_PREFIXES.customer, body.customerId, 'Customer'),
    email: body.email === '' ? null : body.email,
    phone: body.phone,
    shippingAddress: body.shippingAddress,
    billingAddress: body.billingAddress,
    note: body.note === '' ? null : body.note,
    lines: body.lines.map(lineOf),
    shipping:
      body.shipping === null
        ? null
        : { name: body.shipping.name, amount: body.shipping.price.amount },
  };
}

function summaryBody(
  draft: DraftOrderRecord,
  currency: string,
  order: { readonly id: Uuid; readonly name: string } | undefined,
): SummaryBody {
  return {
    id: encodeTypeId(ID_PREFIXES.draftOrder, draft.id),
    name: draftName(draft.number),
    status: draftStatus(draft),
    email: draft.email,
    customerName: draft.customerName,
    itemCount: draft.itemCount,
    total: { amount: draft.totalAmount, currency },
    order:
      order === undefined
        ? null
        : { id: encodeTypeId(ID_PREFIXES.order, order.id), name: order.name },
    version: draft.version,
    createdAt: draft.createdAt.toISOString(),
    updatedAt: draft.updatedAt.toISOString(),
  };
}

function detailBody(
  { cart, lines, ...rest }: CartView,
  images: ReadonlyMap<Uuid, MediaView>,
): Pick<
  DraftBody,
  | 'customerId'
  | 'phone'
  | 'shippingAddress'
  | 'billingAddress'
  | 'note'
  | 'lines'
  | 'shipping'
  | 'totals'
  | 'openedAt'
> {
  // As the customer sees it, so that nobody has to compare two.
  const body = cartBody({ cart, lines, ...rest }, images);
  return {
    customerId:
      cart.customerId === null ? null : encodeTypeId(ID_PREFIXES.customer, cart.customerId),
    phone: cart.phone,
    shippingAddress: body.shippingAddress,
    billingAddress: body.billingAddress,
    note: cart.note ?? '',
    lines: lines.map(({ line, variant }, index) => {
      const shown = body.lines[index];
      invariant(shown !== undefined, 'A cart answers each of its lines');
      return {
        id: shown.id,
        variantId: line.custom === null ? shown.variantId : null,
        title: shown.productTitle,
        variantTitle:
          line.custom === null && variant?.optionValues.length ? shown.variantTitle : '',
        sku: shown.sku,
        image: shown.image,
        quantity: line.quantity,
        price: shown.unitPrice,
        hasOwnPrice: line.fixedPriceAmount !== null,
        taxable: line.custom?.taxable ?? variant?.taxable ?? true,
        requiresShipping: line.custom?.requiresShipping ?? variant?.requiresShipping ?? true,
        total: shown.total,
        isAvailable: shown.availability.available,
      };
    }),
    shipping:
      cart.fixedShipping === null
        ? null
        : {
            name: cart.fixedShipping.name,
            price: { amount: cart.fixedShipping.amount, currency: cart.currencyCode },
          },
    totals: body.totals,
    openedAt: cart.recoveryOpenedAt?.toISOString() ?? null,
  };
}

@Controller()
export class DraftOrdersController {
  readonly #drafts: DraftOrders;
  readonly #stores: Pick<StoreDirectory, 'currencyOf' | 'publicStore'>;
  readonly #domains: Pick<DomainDirectory, 'primaryHostname'>;
  readonly #orders: Pick<OrderLookups, 'ofCarts'>;
  readonly #media: Pick<MediaAccess, 'views'>;
  readonly #storefrontUrl: string;

  constructor(
    @Inject(DraftOrders) drafts: DraftOrders,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'currencyOf' | 'publicStore'>,
    @Inject(DomainDirectory) domains: Pick<DomainDirectory, 'primaryHostname'>,
    @Inject(OrderLookups) orders: Pick<OrderLookups, 'ofCarts'>,
    @Inject(MediaAccess) media: Pick<MediaAccess, 'views'>,
    @Inject(API_ENV) env: Pick<ApiEnv, 'STOREFRONT_URL'>,
  ) {
    this.#drafts = drafts;
    this.#stores = stores;
    this.#domains = domains;
    this.#orders = orders;
    this.#media = media;
    this.#storefrontUrl = env.STOREFRONT_URL;
  }

  async #currencyOf({ storeId }: StoreContext): Promise<string> {
    const currency = await this.#stores.currencyOf(storeId);
    invariant(currency !== null, `Store ${storeId} has no currency`);
    return currency;
  }

  async #body({ storeId }: StoreContext, view: DraftOrderView): Promise<DraftBody> {
    const { cart, draft, token } = view;
    const cartId = draft.cartId;
    const orders = await this.#orders.ofCarts(draft.orderId === null ? [] : [cartId]);
    const hostname = token === null ? null : await this.#domains.primaryHostname(storeId);
    return {
      ...summaryBody(draft, cart.cart.currencyCode, orders.get(cartId)),
      ...detailBody(cart, await this.#media.views(imageIdsOf(cart))),
      message: draft.message,
      sentAt: draft.sentAt?.toISOString() ?? null,
      paymentUrl:
        token === null || hostname === null
          ? null
          : `${this.#storefrontUrl.replace('{domain}', hostname)}/cart/restore/${encodeTypeId(ID_PREFIXES.cart, cartId)}/${token}`,
    };
  }

  async #changed(store: StoreContext, view: DraftOrderView): Promise<DraftBody> {
    noteAudit({ name: draftName(view.draft.number), total: view.draft.totalAmount });
    return this.#body(store, view);
  }

  @Endpoint(listDraftOrders)
  async list(
    @CurrentStore() store: StoreContext,
    @ContractInput() { query }: RouteInput<typeof listDraftOrders>,
  ): Promise<RouteReplyBody<typeof listDraftOrders, 200>> {
    const after = orProblem(decodeCursor(query.cursor, SORT, POSITION));
    const drafts = await this.#drafts.list({
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after: after === null ? null : { at: after[0], id: after[1] as Uuid },
      q: query.q ?? null,
      status: query.status ?? null,
    });
    const { data, page } = pageOf(drafts, query.limit, SORT, ({ createdAt, id }) => [
      createdAt.toISOString(),
      id,
    ]);
    const orders = await this.#orders.ofCarts(
      data.filter(({ orderId }) => orderId !== null).map(({ cartId }) => cartId),
    );
    const currency = await this.#currencyOf(store);
    return {
      data: data.map((draft) => summaryBody(draft, currency, orders.get(draft.cartId))),
      page,
    };
  }

  @Endpoint(createDraftOrder)
  async create(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createDraftOrder>,
  ): Promise<DraftBody> {
    const input = inputOf(body, await this.#currencyOf(store));
    return this.#changed(store, orProblem(await this.#drafts.create(input, userOf(store))));
  }

  @Endpoint(getDraftOrder)
  async get(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof getDraftOrder>,
  ): Promise<DraftBody> {
    return this.#body(store, orProblem(await this.#drafts.get(draftUuid(params.draftOrderId))));
  }

  @Endpoint(replaceDraftOrder)
  async replace(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof replaceDraftOrder>,
  ): Promise<DraftBody> {
    const input = inputOf(body, await this.#currencyOf(store));
    const outcome = orProblem(
      await this.#drafts.replace(draftUuid(params.draftOrderId), expectedVersion, input),
    );
    if (outcome.kind === 'conflict') versionConflict(await this.#body(store, outcome.current));
    return this.#changed(store, outcome.view);
  }

  @Endpoint(deleteDraftOrder)
  async delete(@ContractInput() { params }: RouteInput<typeof deleteDraftOrder>): Promise<void> {
    const draft = orProblem(await this.#drafts.delete(draftUuid(params.draftOrderId)));
    noteAudit({ name: draftName(draft.number) });
  }

  @Endpoint(sendDraftOrder)
  async send(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof sendDraftOrder>,
  ): Promise<DraftBody> {
    const id = draftUuid(params.draftOrderId);
    return this.#changed(
      store,
      orProblem(await this.#drafts.send(id, body.message, userOf(store))),
    );
  }

  @Endpoint(completeDraftOrder)
  async complete(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof completeDraftOrder>,
  ): Promise<DraftBody> {
    const known = await this.#stores.publicStore(store.storeId);
    invariant(known !== null, `Store ${store.storeId} is unknown`);
    const view = orProblem(
      await this.#drafts.complete(draftUuid(params.draftOrderId), body, {
        by: userOf(store),
        locale: known.defaultLocale,
      }),
    );
    return this.#changed(store, view);
  }
}
