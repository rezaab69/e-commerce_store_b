// Discounts in the Admin API (API design §10.2; DSC-001, DSC-002). The tenant interceptor admits the
// caller to the store, checks `discounts:read` or `discounts:write` and opens the store's unit of
// work; `If-Match` arrives as `expectedVersion` (API design §6.2).
import { Controller, Inject } from '@nestjs/common';
import {
  createDiscount,
  deleteDiscount,
  getDiscount,
  listDiscounts,
  type RouteInput,
  type RouteReplyBody,
  updateDiscount,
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

import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import { DiscountUseCases, type DiscountView } from '../application/discounts.ts';
import type { DiscountFields, DiscountTarget, DiscountValue } from '../domain/discount.ts';

type DiscountBody = RouteReplyBody<typeof getDiscount, 200>;
type CreateBody = RouteInput<typeof createDiscount>['body'];
type UpdateBody = RouteInput<typeof updateDiscount>['body'];

const LIST_POSITION = z.tuple([z.coerce.date(), z.uuid()]);

function discountUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.discount, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Discount'));
  return decoded.value;
}

function targetOf(input: CreateBody['target']): DiscountTarget {
  if (input.type === 'order') return input;
  const prefix = input.type === 'products' ? ID_PREFIXES.product : ID_PREFIXES.collection;
  const ids = input.ids.map((id) => {
    const decoded = decodeTypeId(prefix, id);
    invariant(decoded.ok, 'A target passed the contract malformed');
    return decoded.value;
  });
  return { type: input.type, ids };
}

function valueOf(input: CreateBody['value']): DiscountValue {
  return input.kind === 'fixed_amount' ? { kind: input.kind, amount: input.amount.amount } : input;
}

/** The fields a request set; those it left out are absent. */
function fieldsOf(body: UpdateBody): Partial<DiscountFields> {
  const { minSubtotal, minQuantity, usageLimit, usageLimitPerCustomer, startsAt, endsAt } = body;
  return {
    ...(body.code === undefined ? {} : { code: body.code }),
    ...(body.title === undefined ? {} : { title: body.title }),
    ...(body.value === undefined ? {} : { value: valueOf(body.value) }),
    ...(body.target === undefined ? {} : { target: targetOf(body.target) }),
    ...(minSubtotal === undefined ? {} : { minSubtotalAmount: minSubtotal?.amount ?? null }),
    ...(minQuantity === undefined ? {} : { minQuantity }),
    ...(usageLimit === undefined ? {} : { usageLimit }),
    ...(usageLimitPerCustomer === undefined ? {} : { usageLimitPerCustomer }),
    ...(startsAt === undefined ? {} : { startsAt: new Date(startsAt) }),
    ...(endsAt === undefined ? {} : { endsAt: endsAt === null ? null : new Date(endsAt) }),
    ...(body.enabled === undefined ? {} : { enabled: body.enabled }),
  };
}

function targetBody({ discount: { target }, titles }: DiscountView): DiscountBody['target'] {
  if (target.type === 'order') return { type: target.type };
  const prefix = target.type === 'products' ? ID_PREFIXES.product : ID_PREFIXES.collection;
  return {
    type: target.type,
    items: target.ids.map((id) => ({
      id: encodeTypeId(prefix, id),
      title: titles.get(id) ?? null,
    })),
  };
}

function discountBody(view: DiscountView, currency: string): DiscountBody {
  const { discount, state } = view;
  const { value, minSubtotalAmount } = discount;
  return {
    id: encodeTypeId(ID_PREFIXES.discount, discount.id),
    code: discount.code,
    title: discount.title,
    value:
      value.kind === 'fixed_amount'
        ? { kind: value.kind, amount: { amount: value.amount } }
        : value,
    target: targetBody(view),
    minSubtotal: minSubtotalAmount === null ? null : { amount: minSubtotalAmount },
    minQuantity: discount.minQuantity,
    usageLimit: discount.usageLimit,
    usageLimitPerCustomer: discount.usageLimitPerCustomer,
    startsAt: discount.startsAt.toISOString(),
    endsAt: discount.endsAt?.toISOString() ?? null,
    enabled: discount.enabled,
    state,
    currency,
    usedCount: discount.usedCount,
    createdAt: discount.createdAt.toISOString(),
    updatedAt: discount.updatedAt.toISOString(),
    version: discount.version,
  };
}

@Controller()
export class DiscountsController {
  readonly #discounts: DiscountUseCases;
  readonly #stores: Pick<StoreDirectory, 'currencyOf'>;

  constructor(
    @Inject(DiscountUseCases) discounts: DiscountUseCases,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'currencyOf'>,
  ) {
    this.#discounts = discounts;
    this.#stores = stores;
  }

  async #currency({ storeId }: StoreContext): Promise<string> {
    const currency = await this.#stores.currencyOf(storeId);
    invariant(currency !== null, `Store ${storeId} has no currency`);
    return currency;
  }

  @Endpoint(listDiscounts)
  async list(
    @CurrentStore() store: StoreContext,
    @ContractInput() { query }: RouteInput<typeof listDiscounts>,
  ): Promise<RouteReplyBody<typeof listDiscounts, 200>> {
    const { field, direction } = query.sort;
    const sort = `${field}:${direction}`;
    const after = orProblem(decodeCursor(query.cursor, sort, LIST_POSITION));
    const currency = await this.#currency(store);
    const views = await this.#discounts.list({
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      sort: { field, direction },
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after: after === null ? null : { value: after[0], id: after[1] as Uuid },
      search: query.q ?? null,
      state: query.state ?? null,
    });
    const listed = pageOf(views, query.limit, sort, ({ discount }) => [
      discount[field].toISOString(),
      discount.id,
    ]);
    return { data: listed.data.map((view) => discountBody(view, currency)), page: listed.page };
  }

  @Endpoint(createDiscount)
  async create(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createDiscount>,
  ): Promise<DiscountBody> {
    const { startsAt, minSubtotal, ...rest } = body;
    const view = orProblem(
      await this.#discounts.create({
        ...rest,
        value: valueOf(body.value),
        target: targetOf(body.target),
        minSubtotalAmount: minSubtotal?.amount ?? null,
        ...(startsAt === undefined ? {} : { startsAt: new Date(startsAt) }),
        endsAt: body.endsAt === null ? null : new Date(body.endsAt),
      }),
    );
    return discountBody(view, await this.#currency(store));
  }

  @Endpoint(getDiscount)
  async get(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof getDiscount>,
  ): Promise<DiscountBody> {
    const view = orProblem(await this.#discounts.get(discountUuid(params.discountId)));
    return discountBody(view, await this.#currency(store));
  }

  @Endpoint(updateDiscount)
  async update(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateDiscount>,
  ): Promise<DiscountBody> {
    const id = discountUuid(params.discountId);
    const outcome = orProblem(await this.#discounts.update(id, expectedVersion, fieldsOf(body)));
    const currency = await this.#currency(store);
    if (outcome.kind === 'conflict') versionConflict(discountBody(outcome.current, currency));
    return discountBody(outcome.view, currency);
  }

  @Endpoint(deleteDiscount)
  async delete(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, expectedVersion }: RouteInput<typeof deleteDiscount>,
  ): Promise<void> {
    const id = discountUuid(params.discountId);
    const outcome = orProblem(await this.#discounts.delete(id, expectedVersion));
    if (outcome.kind === 'conflict') {
      versionConflict(discountBody(outcome.current, await this.#currency(store)));
    }
  }
}
