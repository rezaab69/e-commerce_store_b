// The store of a Storefront API request (API design §4; system architecture §7.3). Its path names no
// store: the request's credential does, either the storefront server's service token or a headless
// storefront's publishable key. The runtime cannot import modules, so it defines here what it
// needs; the storefront module provides `StorefrontAccess` under the STOREFRONT_ACCESS token.
import type { RouteContract, STORE_STATUSES } from '@sb/contracts';
import type { AppError, Result, Uuid } from '@sb/core';

import type { StoreContext } from './store-context.ts';

/** What the public may know of a store. */
export interface StoreProfile {
  readonly id: Uuid;
  readonly handle: string;
  readonly name: string;
  readonly status: (typeof STORE_STATUSES)[number];
  readonly countryCode: string;
  readonly currencyCode: string;
  readonly defaultLocale: string;
  readonly timezone: string;
  readonly primaryDomain: string;
}

/** An admitted request: the store it reads, for whom, and the draft it previews, if any. */
export interface StorefrontCaller {
  /** For `UnitOfWork.run`: a route of the Storefront API opens its units itself. */
  readonly context: StoreContext;
  readonly profile: StoreProfile;
  /** The theme instance a valid preview token names; `null` for what shoppers see. */
  readonly previewThemeId: Uuid | null;
  /** The merchant's own sites, as the publishable key names them; none for the platform's storefront. */
  readonly ownOrigins: readonly string[];
}

/** What the access reads of a request. */
export interface StorefrontRequest {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

/** Whose requests a rate limit counts together. */
export type StorefrontClient =
  /** The storefront server, for the store its token names by identifier or host. */
  | { readonly kind: 'first_party'; readonly store: string }
  /** Of a publishable key this process knows. */
  | { readonly kind: 'headless'; readonly storeId: Uuid };

export interface StorefrontAccess {
  /**
   * The client of a request as far as this process can tell without asking the database; `null`
   * when it cannot, as for a key it has not seen yet or that does not exist.
   */
  identify(request: StorefrontRequest): StorefrontClient | null;
  /**
   * Admits the request to the store of its credential: `unauthenticated` without a valid one;
   * `not_found` for a host no store is served at; `forbidden` for an origin the key does not
   * allow, and for a store out of service.
   */
  resolve(
    request: StorefrontRequest,
    route: RouteContract,
  ): Promise<Result<StorefrontCaller, AppError>>;
}
