import type { QueryClient } from '@tanstack/react-query';

import type { ConsoleApi } from './api.ts';

/** What every route receives. */
export interface RouterContext {
  readonly api: ConsoleApi;
  readonly queryClient: QueryClient;
}
