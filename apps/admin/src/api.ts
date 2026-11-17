// The admin's API client and its queries (engineering standards §7.1: server state through
// TanStack Query over the typed client; no direct fetch).
import { type ApiClient, createApiClient } from '@sb/api-client';
import { SYSTEM_ROUTES } from '@sb/contracts';
import { queryOptions } from '@tanstack/react-query';

/** The routes the admin calls. Admin surface routes join with their work packages. */
const ADMIN_ROUTES = SYSTEM_ROUTES;

export type AdminApi = ApiClient<typeof ADMIN_ROUTES>;

export function createAdminApi(baseUrl: string): AdminApi {
  return createApiClient(ADMIN_ROUTES, { baseUrl });
}

function versionQueryOptions(api: AdminApi) {
  return queryOptions({
    queryKey: ['system', 'version'] as const,
    queryFn: ({ signal }) => api.getVersion(undefined, { signal }),
  });
}

export type VersionQuery = ReturnType<typeof versionQueryOptions>;

/** The running API's version. Not store-scoped, so its key has no store. */
export function versionQuery(api: AdminApi): VersionQuery {
  return versionQueryOptions(api);
}
