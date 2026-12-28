// The Admin API for programs of a merchant: one client for one store, with an API token.
import { type Client, type ClientOptions, createClient } from './client.ts';
import { OPERATIONS, type Operations } from './generated/admin.ts';

export type * from './generated/admin.ts';
export {
  type CallOptions,
  type ClientOptions,
  type DeprecationWarning,
  type ProblemBody,
  StoreApiError,
} from './client.ts';
export { paginate } from './paginate.ts';

export interface AdminClientOptions extends ClientOptions {
  /** The store of the token, such as `store_01h455vb4pex5vsknk084sn02q`. */
  readonly storeId: string;
  /** An API token of that store (`sbt_…`). A secret: keep it on a server. */
  readonly token: string;
}

export type AdminClient = Client<Operations>;

export function createAdminClient(options: AdminClientOptions): AdminClient {
  const { storeId, token } = options;
  return createClient<Operations>(OPERATIONS, options, {
    headers: { authorization: `Bearer ${token}` },
    params: { storeId },
  });
}
