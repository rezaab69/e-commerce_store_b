// The programs behind requests with an API token (P8-WP1; ADR-026), as the request pipeline needs them:
// to give each its own rate limit before anything is read, and to count what it called. The runtime
// cannot import modules, so it defines here what it needs of the apps module, which provides
// `ApiClients` under the API_CLIENTS token. Letting a token in is `StoreAccess`'s.
import type { RouteContract } from '@sb/contracts';
import type { Uuid } from '@sb/core';

/** What is read of a request to know its client. */
export interface ApiClientRequest {
  readonly headers: { readonly authorization?: string | undefined };
  readonly params: unknown;
}

export interface ApiClient {
  readonly storeId: Uuid;
  /** The API token, or the installation of the app. */
  readonly tokenId: Uuid;
  readonly isApp: boolean;
}

export interface ApiClients {
  /**
   * The client of the request's token, when this process let that token into the store of the path
   * lately; asks nobody. `null` for any other request, whose limit is that of its address: made-up
   * tokens find no bucket of their own.
   */
  identify(request: ApiClientRequest): ApiClient | null;
  /** Counts an answered request of the client. */
  record(client: ApiClient, route: RouteContract, status: number): void;
}

const BEARER = /^Bearer +([^ ]+) *$/i;

/**
 * The token of `Authorization: Bearer`; `null` without one. Another scheme, such as the `Basic` of a
 * proxy in front, is not for the API.
 */
export function bearerTokenOf(authorization: string | undefined): string | null {
  if (authorization === undefined || !/^Bearer(?: |$)/i.test(authorization)) return null;
  // `Bearer` and nothing readable is a token that opens nothing, not the absence of one.
  return BEARER.exec(authorization)?.[1] ?? '';
}
