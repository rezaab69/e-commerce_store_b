// Pickup and local delivery in the Admin API (FUL-004; API design §10.2), in the store's unit of
// work, which the tenant interceptor opened after checking the route's permission.
import { Controller, Inject } from '@nestjs/common';
import {
  createDeliveryOption,
  deleteDeliveryOption,
  listDeliveryOptions,
  type RouteInput,
  type RouteReplyBody,
  updateDeliveryOption,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { DeliveryOptions } from '../application/delivery-options.ts';
import type { DeliveryFields, DeliveryOption } from '../domain/delivery.ts';

type OptionBody = RouteReplyBody<typeof updateDeliveryOption, 200>;

/** The UUID of a TypeID the contract has checked. */
function optionUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.deliveryOption, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Delivery option'));
  return decoded.value;
}

function optionBody({ id, amount, cities, postalPrefixes, ...option }: DeliveryOption): OptionBody {
  return {
    id: encodeTypeId(ID_PREFIXES.deliveryOption, id),
    ...option,
    price: { amount },
    cities: [...cities],
    postalPrefixes: [...postalPrefixes],
  };
}

@Controller()
export class DeliveryOptionsController {
  readonly #options: DeliveryOptions;

  constructor(@Inject(DeliveryOptions) options: DeliveryOptions) {
    this.#options = options;
  }

  @Endpoint(listDeliveryOptions)
  async list(): Promise<RouteReplyBody<typeof listDeliveryOptions, 200>> {
    return { data: (await this.#options.list()).map(optionBody) };
  }

  @Endpoint(createDeliveryOption)
  async create(
    @ContractInput() { body }: RouteInput<typeof createDeliveryOption>,
  ): Promise<OptionBody> {
    const { kind, price, ...fields } = body;
    const option = orProblem(await this.#options.create(kind, { ...fields, amount: price.amount }));
    noteAudit({ kind: option.kind, name: option.name });
    return optionBody(option);
  }

  @Endpoint(updateDeliveryOption)
  async update(
    @ContractInput() { params, body }: RouteInput<typeof updateDeliveryOption>,
  ): Promise<OptionBody> {
    const { price, ...fields } = body;
    // Verified boundary: only the entries without a value are dropped.
    const changes = Object.fromEntries(
      Object.entries({ ...fields, amount: price?.amount }).filter(
        ([, value]) => value !== undefined,
      ),
    ) as Partial<DeliveryFields>;
    const option = orProblem(
      await this.#options.update(optionUuid(params.deliveryOptionId), changes),
    );
    noteAudit({ kind: option.kind, name: option.name });
    return optionBody(option);
  }

  @Endpoint(deleteDeliveryOption)
  async delete(
    @ContractInput() { params }: RouteInput<typeof deleteDeliveryOption>,
  ): Promise<void> {
    orProblem(await this.#options.delete(optionUuid(params.deliveryOptionId)));
  }
}
