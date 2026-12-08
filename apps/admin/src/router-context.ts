import type { IdGenerator } from '@sb/core';
import type { QueryClient } from '@tanstack/react-query';

import type { AdminApi } from './api.ts';
import type { ApiErrorHandlers } from './query-client.ts';

/** What every route receives: the query cache, the API client and the shared error handling. */
export interface RouterContext {
  readonly queryClient: QueryClient;
  readonly api: AdminApi;
  readonly setApiErrorHandlers: (handlers: ApiErrorHandlers) => () => void;
  /** Idempotency keys for changes that must not happen twice (API design §6.2). */
  readonly ids: IdGenerator;
}
