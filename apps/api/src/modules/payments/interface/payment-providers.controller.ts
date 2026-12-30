// Payment methods in the Admin API (API design §10.2; PAY-001, PAY-003, PAY-006, PAY-007). The tenant
// interceptor admits the caller to the store, checks `payments:manage` and opens the store's unit
// of work. An audit entry names the fields a change set, never a credential.
import { Controller, Inject } from '@nestjs/common';
import {
  createPaymentProvider,
  deletePaymentProvider,
  getPaymentMode,
  getPaymentProvider,
  listPaymentProviders,
  PAYMENT_PROVIDERS,
  type RouteInput,
  type RouteReplyBody,
  updatePaymentProvider,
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

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { StoreDirectory } from '../../tenancy/index.ts';
import { PaymentMethods, type PaymentStore } from '../application/methods.ts';
import type { PaymentMethod } from '../domain/method.ts';

type ProviderBody = RouteReplyBody<typeof getPaymentProvider, 200>;

const ProviderName = z.enum(PAYMENT_PROVIDERS);

/** The UUID of a TypeID the contract has checked. */
function methodUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.paymentProvider, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Payment method'));
  return decoded.value;
}

/** Field by field: nothing reaches an answer that is not named here. */
function providerBody(method: PaymentMethod, canHoldPayments: boolean): ProviderBody {
  return {
    id: encodeTypeId(ID_PREFIXES.paymentProvider, method.id),
    provider: ProviderName.parse(method.provider),
    mode: method.mode,
    displayName: method.displayName,
    enabled: method.enabled,
    instructions: method.instructions,
    credentialsHint: method.credentialsHint,
    canHoldPayments,
    createdAt: method.createdAt.toISOString(),
    updatedAt: method.updatedAt.toISOString(),
  };
}

@Controller()
export class PaymentProvidersController {
  readonly #methods: PaymentMethods;
  readonly #stores: Pick<StoreDirectory, 'currencyOf' | 'isDevelopment'>;

  constructor(
    @Inject(PaymentMethods) methods: PaymentMethods,
    @Inject(StoreDirectory) stores: Pick<StoreDirectory, 'currencyOf' | 'isDevelopment'>,
  ) {
    this.#methods = methods;
    this.#stores = stores;
  }

  async #store({ storeId }: StoreContext): Promise<PaymentStore> {
    const currency = await this.#stores.currencyOf(storeId);
    invariant(currency !== null, `Store ${storeId} has no currency`);
    return { storeId, currency, isDevelopment: await this.#stores.isDevelopment(storeId) };
  }

  #body(method: PaymentMethod): ProviderBody {
    return providerBody(method, this.#methods.canHold(method.provider));
  }

  #audited(method: PaymentMethod): ProviderBody {
    noteAudit({ provider: method.provider, mode: method.mode, enabled: method.enabled });
    return this.#body(method);
  }

  @Endpoint(listPaymentProviders)
  async list(): Promise<RouteReplyBody<typeof listPaymentProviders, 200>> {
    const methods = await this.#methods.list();
    // The fake gateway of the integration tests is no method of the contract.
    const known = methods.filter(({ provider }) => ProviderName.safeParse(provider).success);
    return { data: known.map((method) => this.#body(method)) };
  }

  @Endpoint(getPaymentMode)
  async mode(): Promise<RouteReplyBody<typeof getPaymentMode, 200>> {
    return { mode: await this.#methods.mode() };
  }

  @Endpoint(createPaymentProvider)
  async create(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createPaymentProvider>,
  ): Promise<ProviderBody> {
    const method = await this.#methods.create(await this.#store(store), {
      // A manual method has no sandbox.
      mode: 'live',
      ...body,
    });
    return this.#audited(orProblem(method));
  }

  @Endpoint(getPaymentProvider)
  async get(
    @ContractInput() { params }: RouteInput<typeof getPaymentProvider>,
  ): Promise<ProviderBody> {
    return this.#body(orProblem(await this.#methods.get(methodUuid(params.paymentProviderId))));
  }

  @Endpoint(updatePaymentProvider)
  async update(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params, body }: RouteInput<typeof updatePaymentProvider>,
  ): Promise<ProviderBody> {
    const { displayName, instructions, credentials, enabled } = body;
    const method = await this.#methods.update(
      await this.#store(store),
      methodUuid(params.paymentProviderId),
      {
        ...(displayName === undefined ? {} : { displayName }),
        ...(instructions === undefined ? {} : { instructions }),
        ...(credentials === undefined ? {} : { credentials }),
        ...(enabled === undefined ? {} : { enabled }),
      },
    );
    return this.#audited(orProblem(method));
  }

  @Endpoint(deletePaymentProvider)
  async delete(
    @ContractInput() { params }: RouteInput<typeof deletePaymentProvider>,
  ): Promise<void> {
    const { provider, mode } = orProblem(
      await this.#methods.delete(methodUuid(params.paymentProviderId)),
    );
    noteAudit({ provider, mode });
  }
}
