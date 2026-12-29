// Discounts in the Admin API (API design §10.2; DSC-001 to DSC-005). The tenant interceptor admits the
// caller to the store, checks `discounts:read` or `discounts:write` and opens the store's unit of
// work; `If-Match` arrives as `expectedVersion` (API design §6.2).
import { Controller, Inject } from '@nestjs/common';
import {
  createDiscount,
  createDiscountCodes,
  deleteDiscount,
  getDiscount,
  listDiscountCodeBatches,
  listDiscountCodes,
  listDiscounts,
  type RouteInput,
  type RouteReplyBody,
  updateDiscount,
  withdrawDiscountCodes,
} from '@sb/contracts';
import {
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  type IdPrefix,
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
import {
  type DiscountChanges,
  DiscountUseCases,
  type DiscountView,
} from '../application/discounts.ts';
import type { CountedBatch } from '../application/ports.ts';
import { UniqueCodeUseCases } from '../application/unique-codes.ts';
import {
  type DiscountTarget,
  type Eligibility,
  isAutomatic,
  type Offer,
  partsOf,
  type SimpleValue,
} from '../domain/discount.ts';

type DiscountBody = RouteReplyBody<typeof getDiscount, 200>;
type CreateBody = RouteInput<typeof createDiscount>['body'];
type UpdateBody = RouteInput<typeof updateDiscount>['body'];

const LIST_POSITION = z.tuple([z.coerce.date(), z.uuid()]);

function discountUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.discount, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Discount'));
  return decoded.value;
}

const uuidsOf = (prefix: IdPrefix, ids: readonly string[]): readonly Uuid[] =>
  ids.map((id) => {
    const decoded = decodeTypeId(prefix, id);
    invariant(decoded.ok, 'An identifier passed the contract malformed');
    return decoded.value;
  });

function targetOf(input: CreateBody['target']): DiscountTarget {
  if (input.type === 'order') return input;
  const prefix = input.type === 'products' ? ID_PREFIXES.product : ID_PREFIXES.collection;
  return { type: input.type, ids: uuidsOf(prefix, input.ids) };
}

function eligibilityOf(input: CreateBody['eligibility']): Eligibility {
  if (input.type === 'everyone') return input;
  const prefix = input.type === 'segments' ? ID_PREFIXES.segment : ID_PREFIXES.customer;
  return { type: input.type, ids: uuidsOf(prefix, input.ids) };
}

function offerOf(input: CreateBody['buyXGetY']): Offer | null {
  return input === null ? null : { ...input, get: targetOf(input.get) };
}

function valueOf(input: CreateBody['value']): SimpleValue {
  return input.kind === 'fixed_amount' ? { kind: input.kind, amount: input.amount.amount } : input;
}

/** The fields a request set; those it left out are absent. */
function fieldsOf(body: UpdateBody): DiscountChanges {
  const { minSubtotal, minQuantity, usageLimit, usageLimitPerCustomer, startsAt, endsAt } = body;
  return {
    ...(body.code === undefined ? {} : { code: body.code }),
    ...(body.title === undefined ? {} : { title: body.title }),
    ...(body.value === undefined ? {} : { value: valueOf(body.value) }),
    ...(body.buyXGetY === undefined ? {} : { offer: offerOf(body.buyXGetY) }),
    ...(body.target === undefined ? {} : { target: targetOf(body.target) }),
    ...(minSubtotal === undefined ? {} : { minSubtotalAmount: minSubtotal?.amount ?? null }),
    ...(minQuantity === undefined ? {} : { minQuantity }),
    ...(usageLimit === undefined ? {} : { usageLimit }),
    ...(usageLimitPerCustomer === undefined ? {} : { usageLimitPerCustomer }),
    ...(startsAt === undefined ? {} : { startsAt: new Date(startsAt) }),
    ...(endsAt === undefined ? {} : { endsAt: endsAt === null ? null : new Date(endsAt) }),
    ...(body.enabled === undefined ? {} : { enabled: body.enabled }),
    ...(body.priority === undefined ? {} : { priority: body.priority }),
    ...(body.combinesWith === undefined ? {} : { combinesWith: body.combinesWith }),
    ...(body.eligibility === undefined ? {} : { eligibility: eligibilityOf(body.eligibility) }),
  };
}

type Titles = DiscountView['titles'];

function targetBody(target: DiscountTarget, titles: Titles): DiscountBody['target'] {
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

function eligibilityBody(eligibility: Eligibility, titles: Titles): DiscountBody['eligibility'] {
  if (eligibility.type === 'everyone') return eligibility;
  const prefix = eligibility.type === 'segments' ? ID_PREFIXES.segment : ID_PREFIXES.customer;
  return {
    type: eligibility.type,
    // Both leave with what they name, so a name is always there; an erased customer has none.
    items: eligibility.ids.map((id) => ({
      id: encodeTypeId(prefix, id),
      title: titles.get(id) ?? '',
    })),
  };
}

const valueBody = (value: SimpleValue): DiscountBody['value'] =>
  value.kind === 'fixed_amount' ? { kind: value.kind, amount: { amount: value.amount } } : value;

function discountBody(view: DiscountView, currency: string): DiscountBody {
  const { discount, state, titles } = view;
  const { minSubtotalAmount } = discount;
  const { simple, offer } = partsOf(discount.value);
  return {
    id: encodeTypeId(ID_PREFIXES.discount, discount.id),
    code: discount.code,
    title: discount.title,
    automatic: isAutomatic(discount),
    uniqueCodes: discount.uniqueCodes,
    value: valueBody(simple),
    buyXGetY: offer === null ? null : { ...offer, get: targetBody(offer.get, titles) },
    target: targetBody(discount.target, titles),
    eligibility: eligibilityBody(discount.eligibility, titles),
    priority: discount.priority,
    combinesWith: [...discount.combinesWith],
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

const batchBody = (batch: CountedBatch): RouteReplyBody<typeof createDiscountCodes, 201> => ({
  id: encodeTypeId(ID_PREFIXES.discountCodeBatch, batch.id),
  prefix: batch.prefix,
  codesCount: batch.codes,
  usedCount: batch.used,
  createdAt: batch.createdAt.toISOString(),
});

function batchUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.discountCodeBatch, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Batch'));
  return decoded.value;
}

@Controller()
export class DiscountsController {
  readonly #codes: UniqueCodeUseCases;
  readonly #discounts: DiscountUseCases;
  readonly #stores: Pick<StoreDirectory, 'currencyOf'>;

  constructor(
    @Inject(DiscountUseCases) discounts: DiscountUseCases,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'currencyOf'>,
    @Inject(UniqueCodeUseCases) codes: UniqueCodeUseCases,
  ) {
    this.#codes = codes;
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
      automatic: query.automatic ?? null,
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
    const { startsAt, minSubtotal, buyXGetY, ...rest } = body;
    const view = orProblem(
      await this.#discounts.create({
        ...rest,
        value: valueOf(body.value),
        offer: offerOf(buyXGetY),
        target: targetOf(body.target),
        eligibility: eligibilityOf(body.eligibility),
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

  @Endpoint(createDiscountCodes)
  async generateCodes(
    @ContractInput() { params, body }: RouteInput<typeof createDiscountCodes>,
  ): Promise<RouteReplyBody<typeof createDiscountCodes, 201>> {
    return batchBody(orProblem(await this.#codes.generate(discountUuid(params.discountId), body)));
  }

  @Endpoint(listDiscountCodeBatches)
  async batches(
    @ContractInput() { params }: RouteInput<typeof listDiscountCodeBatches>,
  ): Promise<RouteReplyBody<typeof listDiscountCodeBatches, 200>> {
    const batches = orProblem(await this.#codes.batches(discountUuid(params.discountId)));
    return { data: batches.map(batchBody) };
  }

  @Endpoint(listDiscountCodes)
  async codes(
    @ContractInput() { params }: RouteInput<typeof listDiscountCodes>,
  ): Promise<RouteReplyBody<typeof listDiscountCodes, 200>> {
    const codes = orProblem(
      await this.#codes.codesOf(discountUuid(params.discountId), batchUuid(params.batchId)),
    );
    return { data: codes.map(({ code, usedBy }) => ({ code, used: usedBy !== null })) };
  }

  @Endpoint(withdrawDiscountCodes)
  async withdrawCodes(
    @ContractInput() { params }: RouteInput<typeof withdrawDiscountCodes>,
  ): Promise<void> {
    orProblem(
      await this.#codes.withdraw(discountUuid(params.discountId), batchUuid(params.batchId)),
    );
  }
}
