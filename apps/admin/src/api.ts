// The admin's API client and its queries (engineering standards §7.1: server state through
// TanStack Query over the typed client; no direct fetch). Query keys of store data begin with
// the store, so that switching stores never shows another store's data.
import { type ApiClient, createApiClient } from '@sb/api-client';
import {
  AUTH_ROUTES,
  SETTINGS_ROUTES,
  STAFF_ROUTES,
  SYSTEM_ROUTES,
  TENANCY_ROUTES,
} from '@sb/contracts';
import {
  type DataTag,
  type DefaultError,
  type QueryKey,
  queryOptions,
  type UnusedSkipTokenOptions,
} from '@tanstack/react-query';

/** The routes the admin calls; later work packages add theirs. */
const ADMIN_ROUTES = [
  ...SYSTEM_ROUTES,
  ...AUTH_ROUTES,
  ...TENANCY_ROUTES,
  ...STAFF_ROUTES,
  ...SETTINGS_ROUTES,
] as const;

export type AdminApi = ApiClient<typeof ADMIN_ROUTES>;

export function createAdminApi(baseUrl: string): AdminApi {
  return createApiClient(ADMIN_ROUTES, { baseUrl });
}

/** What `GET /me` answers: the caller, their organizations and stores with permissions. */
export type Me = Awaited<ReturnType<AdminApi['getMe']>>;

export type MeStore = Me['stores'][number];

/** What an operation of the API answers. */
export type Answer<K extends keyof AdminApi> = Awaited<ReturnType<AdminApi[K]>>;

/** The options of one admin query, as `queryOptions` gives them: the data type is on the key. */
export type AdminQuery<TData, TKey extends QueryKey> = UnusedSkipTokenOptions<
  TData,
  DefaultError,
  TData,
  TKey
> & { queryKey: DataTag<TKey, TData, DefaultError> };

/** The running API's version. Not store-scoped, so its key has no store. */
export function versionQuery(
  api: AdminApi,
): AdminQuery<Answer<'getVersion'>, readonly ['system', 'version']> {
  return queryOptions({
    queryKey: ['system', 'version'] as const,
    queryFn: ({ signal }) => api.getVersion(undefined, { signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export const ME_QUERY_KEY = ['me'] as const;

/** The signed-in user with their stores; a 401 means nobody is signed in. */
export function meQuery(api: AdminApi): AdminQuery<Me, typeof ME_QUERY_KEY> {
  return queryOptions({
    queryKey: ME_QUERY_KEY,
    queryFn: ({ signal }) => api.getMe(undefined, { signal }),
    staleTime: 30_000,
  });
}

export function storeQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getStore'>, readonly ['stores', string]> {
  return queryOptions({
    queryKey: ['stores', storeId] as const,
    queryFn: ({ signal }) => api.getStore({ params: { storeId } }, { signal }),
  });
}

export function generalSettingsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getGeneralSettings'>, readonly ['stores', string, 'settings', 'general']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'settings', 'general'] as const,
    queryFn: ({ signal }) => api.getGeneralSettings({ params: { storeId } }, { signal }),
  });
}

export function membersQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listMembers'>, readonly ['stores', string, 'members']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'members'] as const,
    queryFn: ({ signal }) => api.listMembers({ params: { storeId } }, { signal }),
  });
}

export function invitationsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listInvitations'>, readonly ['stores', string, 'invitations']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'invitations'] as const,
    queryFn: ({ signal }) =>
      api.listInvitations({ params: { storeId }, query: { limit: 100 } }, { signal }),
  });
}

export function rolesQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listRoles'>, readonly ['stores', string, 'roles']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'roles'] as const,
    queryFn: ({ signal }) => api.listRoles({ params: { storeId } }, { signal }),
    staleTime: 5 * 60_000,
  });
}
