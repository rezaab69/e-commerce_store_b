// Publishable keys in the Admin API (API design §4, §10.2). The tenant interceptor admits the caller,
// checks the permission and opens the store's unit of work.
import { Controller, Inject } from '@nestjs/common';
import {
  createPublishableKey,
  deletePublishableKey,
  listPublishableKeys,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError } from '@sb/core';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { PublishableKeyRecord } from '../application/ports.ts';
import type { PublishableKeys } from '../application/publishable-keys.ts';
import { STOREFRONT_KEYS } from '../storefront.tokens.ts';

type KeyBody = RouteReplyBody<typeof createPublishableKey, 201>;

function keyBody(record: PublishableKeyRecord): KeyBody {
  return {
    id: encodeTypeId(ID_PREFIXES.publishableKey, record.id),
    name: record.name,
    key: record.key,
    allowedOrigins: [...record.allowedOrigins],
    createdAt: record.createdAt.toISOString(),
  };
}

@Controller()
export class PublishableKeysController {
  readonly #keys: PublishableKeys;

  constructor(@Inject(STOREFRONT_KEYS) keys: PublishableKeys) {
    this.#keys = keys;
  }

  @Endpoint(listPublishableKeys)
  async list(
    @CurrentStore() store: StoreContext,
  ): Promise<RouteReplyBody<typeof listPublishableKeys, 200>> {
    return { data: (await this.#keys.list(store.storeId)).map(keyBody) };
  }

  @Endpoint(createPublishableKey)
  async create(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createPublishableKey>,
  ): Promise<KeyBody> {
    return keyBody(orProblem(await this.#keys.create(store.storeId, body)));
  }

  @Endpoint(deletePublishableKey)
  async delete(
    @CurrentStore() store: StoreContext,
    @ContractInput() { params }: RouteInput<typeof deletePublishableKey>,
  ): Promise<void> {
    const id = decodeTypeId(ID_PREFIXES.publishableKey, params.publishableKeyId);
    if (!id.ok) throw new AppErrorException(notFoundError('Publishable key'));
    const deleted = orProblem(await this.#keys.delete(store.storeId, id.value));
    noteAudit({ name: deleted.name });
  }
}
