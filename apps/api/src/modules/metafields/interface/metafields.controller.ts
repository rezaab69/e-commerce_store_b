// A store's own fields in the Admin API (CAT-010; API design §10.2), in the store's unit of work,
// which the tenant interceptor opened after checking the route's permission.
import { Controller, Inject } from '@nestjs/common';
import {
  createMetafieldDefinition,
  deleteMetafieldDefinition,
  getCollectionMetafields,
  getCustomerMetafields,
  getOrderMetafields,
  getProductMetafields,
  getVariantMetafields,
  listMetafieldDefinitions,
  type RouteInput,
  type RouteReplyBody,
  updateCollectionMetafields,
  updateCustomerMetafields,
  updateMetafieldDefinition,
  updateOrderMetafields,
  updateProductMetafields,
  updateVariantMetafields,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, Endpoint } from '../../../runtime/http/endpoint.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import { type Metafield, Metafields } from '../application/metafields.ts';
import type { MetafieldDefinition, MetafieldOwner, MetafieldValue } from '../domain/metafields.ts';

type DefinitionBody = RouteReplyBody<typeof updateMetafieldDefinition, 200>;
type MetafieldsBody = RouteReplyBody<typeof getProductMetafields, 200>;

/** The UUID of a TypeID the contract has checked. */
function uuidOf(kind: MetafieldOwner | 'metafieldDefinition', id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES[kind], id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(kind));
  return decoded.value;
}

function definitionBody({ id, rules, ...definition }: MetafieldDefinition): DefinitionBody {
  return {
    ...definition,
    id: encodeTypeId(ID_PREFIXES.metafieldDefinition, id),
    rules: { ...rules, choices: [...rules.choices] },
  };
}

function metafieldsBody(metafields: readonly Metafield[]): MetafieldsBody {
  return {
    data: metafields.map(({ definition, value }) => ({
      definition: definitionBody(definition),
      value,
    })),
  };
}

@Controller()
export class MetafieldsController {
  readonly #metafields: Metafields;

  constructor(@Inject(Metafields) metafields: Metafields) {
    this.#metafields = metafields;
  }

  @Endpoint(listMetafieldDefinitions)
  async definitions(
    @ContractInput() { query }: RouteInput<typeof listMetafieldDefinitions>,
  ): Promise<RouteReplyBody<typeof listMetafieldDefinitions, 200>> {
    return { data: (await this.#metafields.definitions(query.ownerType)).map(definitionBody) };
  }

  @Endpoint(createMetafieldDefinition)
  async define(
    @ContractInput() { body }: RouteInput<typeof createMetafieldDefinition>,
  ): Promise<DefinitionBody> {
    const definition = orProblem(await this.#metafields.define(body));
    noteAudit({ ownerType: definition.ownerType, key: definition.key, name: definition.name });
    return definitionBody(definition);
  }

  @Endpoint(updateMetafieldDefinition)
  async change(
    @ContractInput()
    { params, body, expectedVersion }: RouteInput<typeof updateMetafieldDefinition>,
  ): Promise<DefinitionBody> {
    const id = uuidOf('metafieldDefinition', params.metafieldDefinitionId);
    const outcome = orProblem(await this.#metafields.change(id, expectedVersion, body));
    if (outcome.kind === 'conflict') versionConflict(definitionBody(outcome.current));
    const { definition } = outcome;
    noteAudit({ ownerType: definition.ownerType, key: definition.key, name: definition.name });
    return definitionBody(definition);
  }

  @Endpoint(deleteMetafieldDefinition)
  async delete(
    @ContractInput() { params }: RouteInput<typeof deleteMetafieldDefinition>,
  ): Promise<void> {
    const id = uuidOf('metafieldDefinition', params.metafieldDefinitionId);
    const { ownerType, key, name } = orProblem(await this.#metafields.delete(id));
    noteAudit({ ownerType, key, name });
  }

  async #read(type: MetafieldOwner, id: string): Promise<MetafieldsBody> {
    return metafieldsBody(orProblem(await this.#metafields.of(type, uuidOf(type, id))));
  }

  async #write(
    type: MetafieldOwner,
    id: string,
    { values }: { readonly values: Readonly<Record<string, MetafieldValue | null>> },
  ): Promise<MetafieldsBody> {
    const saved = orProblem(await this.#metafields.set(type, uuidOf(type, id), values));
    // The keys alone: the values may be a customer's.
    noteAudit({ ownerType: type, ownerId: id, keys: Object.keys(values) });
    return metafieldsBody(saved);
  }

  @Endpoint(getProductMetafields)
  ofProduct(
    @ContractInput() { params }: RouteInput<typeof getProductMetafields>,
  ): Promise<MetafieldsBody> {
    return this.#read('product', params.productId);
  }

  @Endpoint(updateProductMetafields)
  setOfProduct(
    @ContractInput() { params, body }: RouteInput<typeof updateProductMetafields>,
  ): Promise<MetafieldsBody> {
    return this.#write('product', params.productId, body);
  }

  @Endpoint(getVariantMetafields)
  ofVariant(
    @ContractInput() { params }: RouteInput<typeof getVariantMetafields>,
  ): Promise<MetafieldsBody> {
    return this.#read('variant', params.variantId);
  }

  @Endpoint(updateVariantMetafields)
  setOfVariant(
    @ContractInput() { params, body }: RouteInput<typeof updateVariantMetafields>,
  ): Promise<MetafieldsBody> {
    return this.#write('variant', params.variantId, body);
  }

  @Endpoint(getCollectionMetafields)
  ofCollection(
    @ContractInput() { params }: RouteInput<typeof getCollectionMetafields>,
  ): Promise<MetafieldsBody> {
    return this.#read('collection', params.collectionId);
  }

  @Endpoint(updateCollectionMetafields)
  setOfCollection(
    @ContractInput() { params, body }: RouteInput<typeof updateCollectionMetafields>,
  ): Promise<MetafieldsBody> {
    return this.#write('collection', params.collectionId, body);
  }

  @Endpoint(getCustomerMetafields)
  ofCustomer(
    @ContractInput() { params }: RouteInput<typeof getCustomerMetafields>,
  ): Promise<MetafieldsBody> {
    return this.#read('customer', params.customerId);
  }

  @Endpoint(updateCustomerMetafields)
  setOfCustomer(
    @ContractInput() { params, body }: RouteInput<typeof updateCustomerMetafields>,
  ): Promise<MetafieldsBody> {
    return this.#write('customer', params.customerId, body);
  }

  @Endpoint(getOrderMetafields)
  ofOrder(
    @ContractInput() { params }: RouteInput<typeof getOrderMetafields>,
  ): Promise<MetafieldsBody> {
    return this.#read('order', params.orderId);
  }

  @Endpoint(updateOrderMetafields)
  setOfOrder(
    @ContractInput() { params, body }: RouteInput<typeof updateOrderMetafields>,
  ): Promise<MetafieldsBody> {
    return this.#write('order', params.orderId, body);
  }
}
