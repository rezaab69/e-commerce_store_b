// The typed client of the Platform API, and the queries of the console's pages. Every call is
// recorded in the platform's audit log, reads too, so nothing here fetches ahead or in the
// background: a page asks when somebody opens it.
import { type ApiClient, createApiClient } from '@sb/api-client';
import {
  CONSOLE_ACCOUNT_ROUTES,
  CONSOLE_ANNOUNCEMENT_ROUTES,
  CONSOLE_ROUTES,
  CONSOLE_WAITLIST_ROUTES,
  APP_REVIEW_ROUTES,
  THEME_REVIEW_ROUTES,
} from '@sb/contracts';
import {
  type DataTag,
  type DefaultError,
  queryOptions,
  type UnusedSkipTokenOptions,
} from '@tanstack/react-query';

export const PLATFORM_ROUTES = [
  ...CONSOLE_ACCOUNT_ROUTES,
  ...CONSOLE_ROUTES,
  ...CONSOLE_ANNOUNCEMENT_ROUTES,
  ...CONSOLE_WAITLIST_ROUTES,
  ...THEME_REVIEW_ROUTES,
  ...APP_REVIEW_ROUTES,
] as const;

export type ConsoleApi = ApiClient<typeof PLATFORM_ROUTES>;

export function createConsoleApi(): ConsoleApi {
  return createApiClient(PLATFORM_ROUTES, { baseUrl: '/api' });
}

/** What an operation answers. */
export type Answer<K extends keyof ConsoleApi> = Awaited<ReturnType<ConsoleApi[K]>>;

export type Session = Answer<'getConsoleSession'>;
export type PlatformRole = Session['role'];

export const SESSION_KEY = ['session'] as const;

export type SessionQuery = UnusedSkipTokenOptions<
  Session,
  DefaultError,
  Session,
  typeof SESSION_KEY
> & { readonly queryKey: DataTag<typeof SESSION_KEY, Session, DefaultError> };

export function sessionQuery(api: ConsoleApi): SessionQuery {
  return queryOptions({
    queryKey: SESSION_KEY,
    queryFn: () => api.getConsoleSession(),
    staleTime: Number.POSITIVE_INFINITY,
  });
}
