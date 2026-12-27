import { QueryClient } from '@tanstack/react-query';

import { isTransient } from './errors.ts';

const MAX_RETRIES = 2;

/** Asks when a page opens and never by itself: every read is an entry of the audit log. */
export function createConsoleQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failures, error) => failures < MAX_RETRIES && isTransient(error),
        refetchOnReconnect: false,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: false },
    },
  });
}
