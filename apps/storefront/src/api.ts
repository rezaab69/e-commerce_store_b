// The storefront server's client of the API's system routes, for its health checks: the public
// contracts only, through the typed client (engineering standards §7). Store pages read the
// Storefront API through `data/store-api.ts`.
import { ApiError, type ApiErrorKind, type ApiClient, createApiClient } from '@sb/api-client';
import { SYSTEM_ROUTES } from '@sb/contracts';

const STOREFRONT_ROUTES = SYSTEM_ROUTES;

export type StorefrontApi = ApiClient<typeof STOREFRONT_ROUTES>;

export function createStorefrontApi(baseUrl: string, fetchImpl?: typeof fetch): StorefrontApi {
  return createApiClient(STOREFRONT_ROUTES, {
    baseUrl,
    ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
  });
}

/** How long the API may take to answer a readiness check. */
const API_CHECK_TIMEOUT_MS = 2_000;

/**
 * The outcome of asking the API whether it can serve. Not ready is `status` (the API answered
 * 503), `network` (no answer), `contract` (an answer of the wrong shape) or `timeout`.
 */
export type ApiCheck =
  | { readonly ready: true }
  | { readonly ready: false; readonly reason: ApiErrorKind | 'timeout'; readonly error: unknown };

/** Asks the API's readiness, which checks the database; ready includes degraded (no Valkey). */
export async function checkApi(
  api: StorefrontApi,
  timeoutMs: number = API_CHECK_TIMEOUT_MS,
): Promise<ApiCheck> {
  try {
    await api.getReadiness(undefined, { signal: AbortSignal.timeout(timeoutMs) });
    return { ready: true };
  } catch (error) {
    return { ready: false, reason: reasonOf(error), error };
  }
}

/** The client reports a timed-out call as a network failure caused by a `TimeoutError`. */
function reasonOf(error: unknown): ApiErrorKind | 'timeout' {
  if (!(error instanceof ApiError)) return 'network';
  const timedOut = error.cause instanceof DOMException && error.cause.name === 'TimeoutError';
  return timedOut ? 'timeout' : error.kind;
}
