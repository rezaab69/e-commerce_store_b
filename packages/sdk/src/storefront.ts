// The Storefront API for headless storefronts: what shoppers see and do in one store, with a
// publishable key, which is no secret and may be in a page.
import { type Client, type ClientOptions, createClient } from './client.ts';
import { OPERATIONS, type Operations } from './generated/storefront.ts';

export type * from './generated/storefront.ts';
export {
  type CallOptions,
  type ClientOptions,
  type DeprecationWarning,
  type ProblemBody,
  StoreApiError,
} from './client.ts';
export { paginate } from './paginate.ts';

export interface StorefrontClientOptions extends ClientOptions {
  /** A publishable key of the store (`pk_…`). */
  readonly publishableKey: string;
}

export type StorefrontClient = Client<Operations>;

export function createStorefrontClient(options: StorefrontClientOptions): StorefrontClient {
  return createClient<Operations>(OPERATIONS, options, {
    headers: { 'x-publishable-key': options.publishableKey },
    params: {},
  });
}
