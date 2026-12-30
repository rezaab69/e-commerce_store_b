// The programs behind requests with an API token, as the request pipeline asks for them
// (runtime/tenant/api-clients.ts).
import type { RouteContract } from '@sb/contracts';
import { storeScopeOf } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';

import {
  type ApiClient,
  type ApiClientRequest,
  type ApiClients,
  bearerTokenOf,
} from '../../../runtime/tenant/api-clients.ts';
import type { ApiTokenAccess } from '../application/token-access.ts';
import type { UsageRecorder } from '../application/usage-recorder.ts';

export class TokenClients implements ApiClients {
  readonly #access: Pick<ApiTokenAccess, 'known'>;
  readonly #usage: Pick<UsageRecorder, 'record'>;

  constructor(access: Pick<ApiTokenAccess, 'known'>, usage: Pick<UsageRecorder, 'record'>) {
    this.#access = access;
    this.#usage = usage;
  }

  identify({ headers, params }: ApiClientRequest): ApiClient | null {
    const token = bearerTokenOf(headers.authorization);
    const raw: unknown = Reflect.get(Object(params), 'storeId');
    if (token === null || typeof raw !== 'string') return null;
    const storeId = decodeTypeId(ID_PREFIXES.store, raw);
    if (!storeId.ok) return null;
    const program = this.#access.known(storeId.value, token);
    return program === null ? null : { storeId: storeId.value, ...program };
  }

  record({ isApp, storeId, tokenId }: ApiClient, route: RouteContract, status: number): void {
    if (isApp || storeScopeOf(route) !== 'store-path') return;
    this.#usage.record(storeId, tokenId, route.operationId, status);
  }
}
