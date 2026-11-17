import type { QueryClient } from '@tanstack/react-query';

import type { AdminApi } from './api.ts';

/** What every route receives: the query cache and the API client. */
export interface RouterContext {
  readonly queryClient: QueryClient;
  readonly api: AdminApi;
}
