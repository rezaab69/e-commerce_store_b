// The admin's query cache, with the API errors every screen shares handled in one place
// (P1.8.6): an ended session from any call, and failures of changes that the screen does not
// describe itself. `ApiErrorBridge` connects the handlers to the router and the toasts.
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { isTransient, isUnauthenticated } from './errors.ts';

declare module '@tanstack/react-query' {
  interface Register {
    queryMeta: AdminCallMeta;
    mutationMeta: AdminCallMeta;
  }
}

interface AdminCallMeta extends Record<string, unknown> {
  /**
   * `optional`: a 401 is an answer, not an ended session, as for `GET /me` on the sign-in page.
   */
  readonly session?: 'optional';
  /** `local`: the screen describes every failure of this change itself. */
  readonly failures?: 'local';
}

export interface ApiErrorHandlers {
  /**
   * The session ended while the admin was in use. Resolves `true` once the user is on their way to
   * sign in again, after which nothing of the ended session stays in the cache.
   */
  readonly sessionEnded: () => Promise<boolean>;
  /** A change failed in a way its screen does not describe. */
  readonly changeFailed: (error: unknown) => void;
}

/** Until `ApiErrorBridge` has mounted, errors are left to the screens. */
const NO_HANDLERS: ApiErrorHandlers = {
  sessionEnded: () => Promise.resolve(false),
  changeFailed: () => undefined,
};

export interface AdminQueryClient {
  readonly queryClient: QueryClient;
  /** Replaces the handlers; returns a function that restores none. */
  readonly setHandlers: (handlers: ApiErrorHandlers) => () => void;
}

const MAX_RETRIES = 2;

export function createAdminQueryClient(): AdminQueryClient {
  let handlers = NO_HANDLERS;
  const onError = (
    error: unknown,
    meta: AdminCallMeta | undefined,
    kind: 'query' | 'mutation',
  ): void => {
    if (isUnauthenticated(error)) {
      if (meta?.session !== 'optional') {
        void handlers.sessionEnded().then((ended) => {
          if (ended) queryClient.clear();
        });
      }
      return;
    }
    if (kind === 'mutation' && meta?.failures !== 'local') handlers.changeFailed(error);
  };
  const queryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        onError(error, query.meta, 'query');
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _result, mutation) => {
        onError(error, mutation.meta, 'mutation');
      },
    }),
    defaultOptions: {
      // Only what may succeed unchanged is tried again: never a 4xx answer.
      queries: { retry: (failures, error) => failures < MAX_RETRIES && isTransient(error) },
      mutations: { retry: false },
    },
  });
  return {
    queryClient,
    setHandlers: (next) => {
      handlers = next;
      return () => {
        handlers = NO_HANDLERS;
      };
    },
  };
}
