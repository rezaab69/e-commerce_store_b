// Customers in the Admin API (API design §10.2; CUS-001 to CUS-003). The tenant interceptor admits
// the caller to the store, checks `customers:read` or `customers:write` and opens the store's unit
// of work; `If-Match` arrives as `expectedVersion` (API design §6.2). The audit log names the
// customer and the changed fields, never what they hold.
import { Controller, Inject } from '@nestjs/common';
import {
  createCustomer,
  createCustomerAddress,
  deleteCustomerAddress,
  getCustomer,
  listCustomers,
  type RouteInput,
  type RouteReplyBody,
  updateCustomer,
  updateCustomerAddress,
} from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, invariant, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import { CustomerUseCases } from '../application/customers.ts';
import { definedFields } from './defined-fields.ts';
import {
  type AddressBody,
  addressBody,
  type CustomerBody,
  customerBody,
  summaryBody,
} from './customer-bodies.ts';

const LIST_POSITION = z.tuple([z.coerce.date(), z.uuid()]);

function customerUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.customer, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Customer'));
  return decoded.value;
}

export function addressUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.customerAddress, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Address'));
  return decoded.value;
}

@Controller()
export class CustomersController {
  readonly #customers: CustomerUseCases;
  readonly #stores: StoreDirectory;

  constructor(
    @Inject(CustomerUseCases) customers: CustomerUseCases,
    @Inject(StoreDirectory) stores: StoreDirectory,
  ) {
    this.#customers = customers;
    this.#stores = stores;
  }

  async #currency({ storeId }: StoreContext): Promise<string> {
    const currency = await this.#stores.currencyOf(storeId);
    invariant(currency !== null, `Store ${storeId} has no currency`);
    return currency;
  }

  @Endpoint(listCustomers)
  async list(
    @CurrentStore() store: StoreContext,
    @ContractInput() { query }: RouteInput<typeof listCustomers>,
  ): Promise<RouteReplyBody<typeof listCustomers, 200>> {
    const { field, direction } = query.sort;
    const sort = `${field}:${direction}`;
    const after = orProblem(decodeCursor(query.cursor, sort, LIST_POSITION));
    const [currency, customers] = await Promise.all([
      this.#currency(store),
      this.#customers.list({
        // One more than the page: it tells whether there is a next one.
        limit: query.limit + 1,
        sort: { field, direction },
        // Verified boundary: the cursor's schema checked that the identifier is a UUID.
        after: after === null ? null : { value: after[0], id: after[1] as Uuid },
        search: query.q ?? null,
        state: query.state ?? null,
      }),
    ]);
    const listed = pageOf(customers, query.limit, sort, (customer) => [
      customer[field].toISOString(),
      customer.id,
    ]);
    return {
      data: listed.data.map((customer) => summaryBody(customer, currency)),
      page: listed.page,
    };
  }

  @Endpoint(createCustomer)
  async create(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createCustomer>,
  ): Promise<CustomerBody> {
    const view = orProblem(await this.#customers.create(body));
    return customerBody(view, await this.#currency(store));
  }

  @Endpoint(getCustomer)
  async get(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof getCustomer>,
  ): Promise<CustomerBody> {
    const view = orProblem(await this.#customers.get(customerUuid(params.customerId)));
    return customerBody(view, await this.#currency(store));
  }

  @Endpoint(updateCustomer)
  async update(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateCustomer>,
  ): Promise<CustomerBody> {
    const outcome = orProblem(
      await this.#customers.update(
        customerUuid(params.customerId),
        expectedVersion,
        definedFields(body),
      ),
    );
    const currency = await this.#currency(store);
    if (outcome.kind === 'conflict') versionConflict(customerBody(outcome.current, currency));
    return customerBody(outcome.view, currency);
  }

  @Endpoint(createCustomerAddress)
  async addAddress(
    @ContractInput() { params, body }: RouteInput<typeof createCustomerAddress>,
  ): Promise<AddressBody> {
    const { isDefault, ...fields } = body;
    const id = customerUuid(params.customerId);
    return addressBody(
      orProblem(await this.#customers.addAddress(id, fields, isDefault, 'context')),
    );
  }

  @Endpoint(updateCustomerAddress)
  async updateAddress(
    @ContractInput() { params, body }: RouteInput<typeof updateCustomerAddress>,
  ): Promise<AddressBody> {
    const { isDefault = false, ...fields } = body;
    return addressBody(
      orProblem(
        await this.#customers.updateAddress(
          customerUuid(params.customerId),
          addressUuid(params.addressId),
          definedFields(fields),
          isDefault,
          'context',
        ),
      ),
    );
  }

  @Endpoint(deleteCustomerAddress)
  async deleteAddress(
    @ContractInput() { params }: RouteInput<typeof deleteCustomerAddress>,
  ): Promise<void> {
    orProblem(
      await this.#customers.deleteAddress(
        customerUuid(params.customerId),
        addressUuid(params.addressId),
        'context',
      ),
    );
  }
}
