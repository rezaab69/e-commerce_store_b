// The admin's API client and its queries (engineering standards §7.1: server state through
// TanStack Query over the typed client; no direct fetch). Query keys of store data begin with
// the store, so that switching stores never shows another store's data.
import { type ApiClient, ApiError, createApiClient } from '@sb/api-client';
import {
  ANNOUNCEMENT_ROUTES,
  SITE_ROUTES,
  API_TOKEN_ROUTES,
  APP_ROUTES,
  AUDIT_ROUTES,
  BILLING_ROUTES,
  ABANDONED_CHECKOUT_ROUTES,
  ANALYTICS_ROUTES,
  PRODUCT_FEED_ROUTES,
  TRACKING_SETTINGS_ROUTES,
  AUTH_ROUTES,
  BULK_ROUTES,
  SAVED_SECTION_ROUTES,
  SAVED_VIEW_ROUTES,
  CATALOG_ROUTES,
  COLLECTION_ROUTES,
  CUSTOMER_ROUTES,
  DISCOUNT_ROUTES,
  DRAFT_ORDER_ROUTES,
  INVOICE_SETTINGS_ROUTES,
  METAFIELD_ROUTES,
  REVIEW_ROUTES,
  REVIEW_SETTINGS_ROUTES,
  NOTIFICATION_ROUTES,
  ORDER_DOCUMENT_ROUTES,
  ORDER_ROUTES,
  PAYMENT_ROUTES,
  SHIPPING_ROUTES,
  TAX_ROUTES,
  INVENTORY_ROUTES,
  LAUNCH_ROUTES,
  LEGAL_ROUTES,
  TRUST_ROUTES,
  USAGE_ROUTES,
  MEDIA_ROUTES,
  MENU_ROUTES,
  PAGE_ROUTES,
  POLICY_ROUTES,
  type PolicyType,
  DOMAIN_ROUTES,
  REDIRECT_ROUTES,
  SAMPLE_DATA_ROUTES,
  SEGMENT_ROUTES,
  SETTINGS_ROUTES,
  STAFF_ROUTES,
  SYSTEM_ROUTES,
  TENANCY_ROUTES,
  THEME_PRESENCE,
  THEME_ROUTES,
  APP_LISTING_ROUTES,
  THEME_SUBMISSION_ROUTES,
  WAITLIST_ROUTES,
  WEBHOOK_ROUTES,
} from '@sb/contracts';
import {
  type DataTag,
  type DefaultError,
  type QueryKey,
  queryOptions,
  type UnusedSkipTokenOptions,
} from '@tanstack/react-query';

/** The routes the admin calls; later work packages add theirs. */
export const ADMIN_ROUTES = [
  ...SYSTEM_ROUTES,
  ...LEGAL_ROUTES,
  ...TRUST_ROUTES,
  ...SITE_ROUTES,
  ...ANNOUNCEMENT_ROUTES,
  ...WAITLIST_ROUTES,
  ...AUTH_ROUTES,
  ...TENANCY_ROUTES,
  ...STAFF_ROUTES,
  ...SETTINGS_ROUTES,
  ...CATALOG_ROUTES,
  ...COLLECTION_ROUTES,
  ...NOTIFICATION_ROUTES,
  ...ORDER_ROUTES,
  ...ORDER_DOCUMENT_ROUTES,
  ...DRAFT_ORDER_ROUTES,
  ...INVOICE_SETTINGS_ROUTES,
  ...METAFIELD_ROUTES,
  ...REVIEW_ROUTES,
  ...REVIEW_SETTINGS_ROUTES,
  ...ABANDONED_CHECKOUT_ROUTES,
  ...ANALYTICS_ROUTES,
  ...TRACKING_SETTINGS_ROUTES,
  ...PRODUCT_FEED_ROUTES,
  ...CUSTOMER_ROUTES,
  ...SEGMENT_ROUTES,
  ...DISCOUNT_ROUTES,
  ...PAYMENT_ROUTES,
  ...SHIPPING_ROUTES,
  ...TAX_ROUTES,
  ...INVENTORY_ROUTES,
  ...MEDIA_ROUTES,
  ...BULK_ROUTES,
  ...SAVED_VIEW_ROUTES,
  ...SAVED_SECTION_ROUTES,
  ...MENU_ROUTES,
  ...POLICY_ROUTES,
  ...PAGE_ROUTES,
  ...REDIRECT_ROUTES,
  ...DOMAIN_ROUTES,
  ...SAMPLE_DATA_ROUTES,
  ...LAUNCH_ROUTES,
  ...USAGE_ROUTES,
  ...AUDIT_ROUTES,
  ...API_TOKEN_ROUTES,
  ...APP_ROUTES,
  ...WEBHOOK_ROUTES,
  ...BILLING_ROUTES,
  ...THEME_ROUTES,
  ...THEME_SUBMISSION_ROUTES,
  ...APP_LISTING_ROUTES,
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

export type SavedView = Answer<'createSavedView'>;
export type SavedSection = Answer<'createSavedSection'>;
export type DraftOrder = Answer<'getDraftOrder'>;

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

/** The external identity provider that the platform offers, if it offers one. */
export function externalSignInQuery(
  api: AdminApi,
): AdminQuery<Answer<'getExternalSignIn'>, readonly ['external-sign-in']> {
  return queryOptions({
    queryKey: ['external-sign-in'] as const,
    queryFn: ({ signal }) => api.getExternalSignIn(undefined, { signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function preferencesQuery(
  api: AdminApi,
): AdminQuery<Answer<'getMyPreferences'>, readonly ['account', 'preferences']> {
  return queryOptions({
    queryKey: ['account', 'preferences'] as const,
    queryFn: ({ signal }) => api.getMyPreferences(undefined, { signal }),
  });
}

/** What the platform announces; asked again every ten minutes, as pages stay open for days. */
export function announcementsQuery(
  api: AdminApi,
  locale: string,
): AdminQuery<Answer<'listAnnouncements'>, readonly ['announcements', string]> {
  return queryOptions({
    queryKey: ['announcements', locale] as const,
    queryFn: ({ signal }) => api.listAnnouncements({ query: { locale } }, { signal }),
    staleTime: 600_000,
    refetchInterval: 600_000,
    retry: false,
  });
}

export function accountSecurityQuery(
  api: AdminApi,
): AdminQuery<Answer<'getAccountSecurity'>, readonly ['account', 'security']> {
  return queryOptions({
    queryKey: ['account', 'security'] as const,
    queryFn: ({ signal }) => api.getAccountSecurity(undefined, { signal }),
  });
}

export function sessionsQuery(
  api: AdminApi,
): AdminQuery<Answer<'listSessions'>, readonly ['account', 'sessions']> {
  return queryOptions({
    queryKey: ['account', 'sessions'] as const,
    queryFn: ({ signal }) => api.listSessions(undefined, { signal }),
  });
}

export function signInsQuery(
  api: AdminApi,
): AdminQuery<Answer<'listSignIns'>, readonly ['account', 'sign-ins']> {
  return queryOptions({
    queryKey: ['account', 'sign-ins'] as const,
    queryFn: ({ signal }) => api.listSignIns(undefined, { signal }),
  });
}

type AuditLogRequest = NonNullable<Parameters<AdminApi['listAuditLog']>[0]['query']>;

export type AuditLogEntry = Answer<'listAuditLog'>['data'][number];

export function auditLogQuery(
  api: AdminApi,
  storeId: string,
  query: AuditLogRequest,
): AdminQuery<Answer<'listAuditLog'>, readonly ['stores', string, 'audit-log', AuditLogRequest]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'audit-log', query] as const,
    queryFn: ({ signal }) => api.listAuditLog({ params: { storeId }, query }, { signal }),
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

export function customerAccountsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<
  Answer<'getCustomerAccountsSettings'>,
  readonly ['stores', string, 'settings', 'customer-accounts']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'settings', 'customer-accounts'] as const,
    queryFn: ({ signal }) => api.getCustomerAccountsSettings({ params: { storeId } }, { signal }),
  });
}

export function trackingSettingsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getTrackingSettings'>, readonly ['stores', string, 'settings', 'tracking']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'settings', 'tracking'] as const,
    queryFn: ({ signal }) => api.getTrackingSettings({ params: { storeId } }, { signal }),
  });
}

export function checkoutSettingsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getCheckoutSettings'>, readonly ['stores', string, 'settings', 'checkout']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'settings', 'checkout'] as const,
    queryFn: ({ signal }) => api.getCheckoutSettings({ params: { storeId } }, { signal }),
  });
}

export function storefrontSettingsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<
  Answer<'getStorefrontSettings'>,
  readonly ['stores', string, 'settings', 'storefront']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'settings', 'storefront'] as const,
    queryFn: ({ signal }) => api.getStorefrontSettings({ params: { storeId } }, { signal }),
  });
}

/** The store's subscription and the plans it can have. */
export function billingQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getBilling'>, readonly ['stores', string, 'billing']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'billing'] as const,
    queryFn: ({ signal }) => api.getBilling({ params: { storeId } }, { signal }),
    staleTime: 0,
  });
}

/** Whom the invoices of the store's organization are made out to. */
export function billingDetailsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getBillingDetails'>, readonly ['stores', string, 'billing-details']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'billing-details'] as const,
    queryFn: ({ signal }) => api.getBillingDetails({ params: { storeId } }, { signal }),
  });
}

/** How much of its plan the store uses; every screen that adds something asks again. */
export function usageQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getUsage'>, readonly ['stores', string, 'usage']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'usage'] as const,
    queryFn: ({ signal }) => api.getUsage({ params: { storeId } }, { signal }),
    staleTime: 0,
  });
}

/** What the store still needs: asked again on every visit of Home. */
export function launchReadinessQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getLaunchReadiness'>, readonly ['stores', string, 'launch-readiness']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'launch-readiness'] as const,
    queryFn: ({ signal }) => api.getLaunchReadiness({ params: { storeId } }, { signal }),
    staleTime: 0,
  });
}

export function sampleDataQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getSampleData'>, readonly ['stores', string, 'sample-data']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'sample-data'] as const,
    queryFn: ({ signal }) => api.getSampleData({ params: { storeId } }, { signal }),
    staleTime: 0,
  });
}

export function notificationSettingsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<
  Answer<'getNotificationSettings'>,
  readonly ['stores', string, 'settings', 'notifications']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'settings', 'notifications'] as const,
    queryFn: ({ signal }) => api.getNotificationSettings({ params: { storeId } }, { signal }),
  });
}

export function notificationPreferencesQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<
  Answer<'getNotificationPreferences'>,
  readonly ['stores', string, 'notifications', 'preferences']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'notifications', 'preferences'] as const,
    queryFn: ({ signal }) => api.getNotificationPreferences({ params: { storeId } }, { signal }),
  });
}

export function notificationTemplatesQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<
  Answer<'listNotificationTemplates'>,
  readonly ['stores', string, 'notifications', 'templates']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'notifications', 'templates'] as const,
    queryFn: ({ signal }) => api.listNotificationTemplates({ params: { storeId } }, { signal }),
  });
}

export type NotificationType = Answer<'previewNotification'>['type'];

export function emailTemplateQuery(
  api: AdminApi,
  storeId: string,
  type: NotificationType,
  locale: string,
): AdminQuery<
  Answer<'getEmailTemplate'>,
  readonly ['stores', string, 'notifications', 'template', NotificationType, string]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'notifications', 'template', type, locale] as const,
    queryFn: ({ signal }) =>
      api.getEmailTemplate({ params: { storeId, type, locale } }, { signal }),
  });
}

export function notificationPreviewQuery(
  api: AdminApi,
  storeId: string,
  type: NotificationType,
): AdminQuery<
  Answer<'previewNotification'>,
  readonly ['stores', string, 'notifications', 'preview', NotificationType]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'notifications', 'preview', type] as const,
    queryFn: ({ signal }) => api.previewNotification({ params: { storeId, type } }, { signal }),
  });
}

export type EmailMessage = Answer<'listEmailMessages'>['data'][number];

export function emailMessagesQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listEmailMessages'>,
): AdminQuery<
  Answer<'listEmailMessages'>,
  readonly ['stores', string, 'notifications', 'messages', ListQuery<'listEmailMessages'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'notifications', 'messages', query] as const,
    queryFn: ({ signal }) => api.listEmailMessages({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

export function paymentMethodsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getPaymentProvider'>[], readonly ['stores', string, 'payment-methods']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'payment-methods'] as const,
    queryFn: async ({ signal }) => {
      const { data } = await api.listPaymentProviders({ params: { storeId } }, { signal });
      return data;
    },
  });
}

export function taxSettingsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getTaxSettings'>, readonly ['stores', string, 'settings', 'taxes']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'settings', 'taxes'] as const,
    queryFn: ({ signal }) => api.getTaxSettings({ params: { storeId } }, { signal }),
  });
}

/** Every rate of the store: the API answers at most 100 at a time. */
export function taxRatesQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'createTaxRate'>[], readonly ['stores', string, 'tax-rates']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'tax-rates'] as const,
    queryFn: async ({ signal }) => {
      const rates: Answer<'createTaxRate'>[] = [];
      let cursor: string | null = null;
      do {
        const query = { limit: 100, ...(cursor === null ? {} : { cursor }) };
        const page: Answer<'listTaxRates'> = await api.listTaxRates(
          { params: { storeId }, query },
          { signal },
        );
        rates.push(...page.data);
        cursor = page.page.nextCursor;
      } while (cursor !== null);
      return rates;
    },
  });
}

/** Every zone of the store with its rates: a store has at most 50 zones. */
export function shippingZonesQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listShippingZones'>, readonly ['stores', string, 'shipping-zones']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'shipping-zones'] as const,
    queryFn: ({ signal }) =>
      api.listShippingZones({ params: { storeId }, query: { limit: 100 } }, { signal }),
  });
}

export function deliveryOptionsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listDeliveryOptions'>, readonly ['stores', string, 'delivery-options']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'delivery-options'] as const,
    queryFn: ({ signal }) => api.listDeliveryOptions({ params: { storeId } }, { signal }),
  });
}

export function invoiceSettingsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getInvoiceSettings'>, readonly ['stores', string, 'settings', 'invoices']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'settings', 'invoices'] as const,
    queryFn: ({ signal }) => api.getInvoiceSettings({ params: { storeId } }, { signal }),
  });
}

export type MetafieldDefinition = Answer<'listMetafieldDefinitions'>['data'][number];
export type Review = Answer<'listReviews'>['data'][number];

/** The fields of the store's own (CAT-010), of every kind of record. */
export type ApiToken = Answer<'listApiTokens'>['data'][number];

export function apiTokensQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listApiTokens'>, readonly ['stores', string, 'api-tokens']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'api-tokens'] as const,
    queryFn: ({ signal }) => api.listApiTokens({ params: { storeId } }, { signal }),
  });
}

export function apiTokenUsageQuery(
  api: AdminApi,
  storeId: string,
  apiTokenId: string,
  days: number,
): AdminQuery<
  Answer<'getApiTokenUsage'>,
  readonly ['stores', string, 'api-tokens', string, 'usage', number]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'api-tokens', apiTokenId, 'usage', days] as const,
    queryFn: ({ signal }) =>
      api.getApiTokenUsage({ params: { storeId, apiTokenId }, query: { days } }, { signal }),
  });
}

export type AppInstallation = Answer<'listAppInstallations'>['data'][number];
export type OwnApp = Answer<'listApps'>['data'][number];
export type Partner = Answer<'getPartner'>;
export type AppSubmission = Answer<'listAppSubmissions'>['data'][number];
/** What an app sent the browser with, as the API takes it. */
export type AuthorizationRequest = Parameters<AdminApi['authorizeApp']>[0]['body'];

/** The apps of a store, for everybody who works in it. */
export function appInstallationsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listAppInstallations'>, readonly ['stores', string, 'app-installations']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'app-installations'] as const,
    queryFn: ({ signal }) => api.listAppInstallations({ params: { storeId } }, { signal }),
  });
}

export function appConsentQuery(
  api: AdminApi,
  storeId: string,
  request: AuthorizationRequest,
): AdminQuery<
  Answer<'getAppConsent'>,
  readonly ['stores', string, 'app-consent', AuthorizationRequest]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'app-consent', request] as const,
    queryFn: ({ signal }) => api.getAppConsent({ params: { storeId }, query: request }, { signal }),
  });
}

/** The apps an organization makes. */
export function ownAppsQuery(
  api: AdminApi,
  orgId: string,
): AdminQuery<Answer<'listApps'>, readonly ['organizations', string, 'apps']> {
  return queryOptions({
    queryKey: ['organizations', orgId, 'apps'] as const,
    queryFn: ({ signal }) => api.listApps({ params: { orgId } }, { signal }),
  });
}

/** `null` for an organization that is no partner. */
export function themeSubmissionsQuery(
  api: AdminApi,
  orgId: string,
): AdminQuery<
  Answer<'listThemeSubmissions'>,
  readonly ['organizations', string, 'theme-submissions']
> {
  return queryOptions({
    queryKey: ['organizations', orgId, 'theme-submissions'] as const,
    queryFn: ({ signal }) => api.listThemeSubmissions({ params: { orgId } }, { signal }),
  });
}

export function partnerQuery(
  api: AdminApi,
  orgId: string,
): AdminQuery<Partner | null, readonly ['organizations', string, 'partner']> {
  return queryOptions({
    queryKey: ['organizations', orgId, 'partner'] as const,
    queryFn: async ({ signal }) => {
      try {
        return await api.getPartner({ params: { orgId } }, { signal });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  });
}

export type Webhook = Answer<'listWebhooks'>['data'][number];
export type WebhookDelivery = Answer<'listWebhookDeliveries'>['data'][number];

export function webhooksQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listWebhooks'>, readonly ['stores', string, 'webhooks']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'webhooks'] as const,
    queryFn: ({ signal }) => api.listWebhooks({ params: { storeId } }, { signal }),
  });
}

export function webhookDeliveryQuery(
  api: AdminApi,
  storeId: string,
  webhookId: string,
  webhookDeliveryId: string,
): AdminQuery<
  Answer<'getWebhookDelivery'>,
  readonly ['stores', string, 'webhooks', string, 'delivery', string]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'webhooks', webhookId, 'delivery', webhookDeliveryId] as const,
    queryFn: ({ signal }) =>
      api.getWebhookDelivery({ params: { storeId, webhookId, webhookDeliveryId } }, { signal }),
  });
}

export function metafieldDefinitionsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<
  Answer<'listMetafieldDefinitions'>,
  readonly ['stores', string, 'metafields', 'definitions']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'metafields', 'definitions'] as const,
    queryFn: ({ signal }) =>
      api.listMetafieldDefinitions({ params: { storeId }, query: {} }, { signal }),
  });
}

export function reviewSettingsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getReviewSettings'>, readonly ['stores', string, 'settings', 'reviews']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'settings', 'reviews'] as const,
    queryFn: ({ signal }) => api.getReviewSettings({ params: { storeId } }, { signal }),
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

/** What the marketplace has for a store (P8.5.1). */
export function marketplaceAppsQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listMarketplaceApps'>,
): AdminQuery<
  Answer<'listMarketplaceApps'>,
  readonly ['stores', string, 'marketplace', 'list', ListQuery<'listMarketplaceApps'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'marketplace', 'list', query] as const,
    queryFn: ({ signal }) => api.listMarketplaceApps({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

export function marketplaceAppQuery(
  api: AdminApi,
  storeId: string,
  appId: string,
): AdminQuery<
  Answer<'getMarketplaceApp'>,
  readonly ['stores', string, 'marketplace', 'app', string]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'marketplace', 'app', appId] as const,
    queryFn: ({ signal }) => api.getMarketplaceApp({ params: { storeId, appId } }, { signal }),
  });
}

/** What an organization sent to have its apps listed (P8.5.2). */
export function appSubmissionsQuery(
  api: AdminApi,
  orgId: string,
): AdminQuery<Answer<'listAppSubmissions'>, readonly ['organizations', string, 'app-submissions']> {
  return queryOptions({
    queryKey: ['organizations', orgId, 'app-submissions'] as const,
    queryFn: ({ signal }) => api.listAppSubmissions({ params: { orgId } }, { signal }),
  });
}

/** The query of an operation that lists: what its `query` takes. */
export type ListQuery<K extends keyof AdminApi> =
  NonNullable<Parameters<AdminApi[K]>[0]> extends {
    query?: infer Q;
  }
    ? NonNullable<Q>
    : never;

export type Product = Answer<'getProduct'>;
export type ProductSummary = Answer<'listProducts'>['data'][number];
export type Collection = Answer<'getCollection'>;
export type Order = Answer<'getOrder'>;

export type OrderSummary = Answer<'listOrders'>['data'][number];

export type OrderEvent = Answer<'listOrderEvents'>['data'][number];

export type Customer = Answer<'getCustomer'>;
export type Discount = Answer<'getDiscount'>;
export type DiscountCodeBatch = Answer<'listDiscountCodeBatches'>['data'][number];
export type CustomerSummary = Answer<'listCustomers'>['data'][number];
export type Media = Answer<'getMedia'>;
export type InventoryLevel = Answer<'listInventoryLevels'>['data'][number];
export type BulkJob = Answer<'getBulkJob'>;
export type Menu = Answer<'getMenu'>;
export type ThemeInstance = Answer<'getTheme'>;
export type ThemeManifestAnswer = Answer<'getThemeManifest'>;

/** A page of the store's products (CAT-006), as the product list asks for it. */
export function productsQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listProducts'>,
): AdminQuery<
  Answer<'listProducts'>,
  readonly ['stores', string, 'products', 'list', ListQuery<'listProducts'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'products', 'list', query] as const,
    queryFn: ({ signal }) => api.listProducts({ params: { storeId }, query }, { signal }),
    // The page stays on screen while the next one loads (UX §5 "Loading").
    placeholderData: (previous) => previous,
  });
}

export function savedSectionsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listSavedSections'>, readonly ['stores', string, 'saved-sections']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'saved-sections'] as const,
    queryFn: ({ signal }) => api.listSavedSections({ params: { storeId } }, { signal }),
  });
}

export function savedViewsQuery(
  api: AdminApi,
  storeId: string,
  list: SavedView['list'],
): AdminQuery<
  Answer<'listSavedViews'>,
  readonly ['stores', string, 'saved-views', SavedView['list']]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'saved-views', list] as const,
    queryFn: ({ signal }) =>
      api.listSavedViews({ params: { storeId }, query: { list } }, { signal }),
  });
}

export function productQuery(
  api: AdminApi,
  storeId: string,
  productId: string,
): AdminQuery<Product, readonly ['stores', string, 'products', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'products', productId] as const,
    queryFn: ({ signal }) => api.getProduct({ params: { storeId, productId } }, { signal }),
  });
}

export function collectionsQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listCollections'>,
): AdminQuery<
  Answer<'listCollections'>,
  readonly ['stores', string, 'collections', 'list', ListQuery<'listCollections'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'collections', 'list', query] as const,
    queryFn: ({ signal }) => api.listCollections({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

export function collectionQuery(
  api: AdminApi,
  storeId: string,
  collectionId: string,
): AdminQuery<Collection, readonly ['stores', string, 'collections', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'collections', collectionId] as const,
    queryFn: ({ signal }) => api.getCollection({ params: { storeId, collectionId } }, { signal }),
  });
}

/** Every product of a manual collection, in its order: at most 5,000, read page by page. */
export function collectionProductsQuery(
  api: AdminApi,
  storeId: string,
  collectionId: string,
): AdminQuery<
  Answer<'listCollectionProducts'>['data'],
  readonly ['stores', string, 'collections', string, 'products']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'collections', collectionId, 'products'] as const,
    queryFn: async ({ signal }) => {
      const products: Answer<'listCollectionProducts'>['data'][number][] = [];
      let cursor: string | undefined;
      do {
        const page = await api.listCollectionProducts(
          {
            params: { storeId, collectionId },
            query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
          },
          { signal },
        );
        products.push(...page.data);
        cursor = page.page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return products;
    },
  });
}

/** A page of the store's discounts (DSC-001). */
export function discountsQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listDiscounts'>,
): AdminQuery<
  Answer<'listDiscounts'>,
  readonly ['stores', string, 'discounts', 'list', ListQuery<'listDiscounts'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'discounts', 'list', query] as const,
    queryFn: ({ signal }) => api.listDiscounts({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

export function discountQuery(
  api: AdminApi,
  storeId: string,
  discountId: string,
): AdminQuery<Discount, readonly ['stores', string, 'discounts', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'discounts', discountId] as const,
    queryFn: ({ signal }) => api.getDiscount({ params: { storeId, discountId } }, { signal }),
  });
}

/** The batches of a discount's unique codes (DSC-007). */
export function discountCodeBatchesQuery(
  api: AdminApi,
  storeId: string,
  discountId: string,
): AdminQuery<
  Answer<'listDiscountCodeBatches'>,
  readonly ['stores', string, 'discounts', string, 'codes']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'discounts', discountId, 'codes'] as const,
    queryFn: ({ signal }) =>
      api.listDiscountCodeBatches({ params: { storeId, discountId } }, { signal }),
  });
}

/** A page of the store's orders (ORD-001). */
export function ordersQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listOrders'>,
): AdminQuery<
  Answer<'listOrders'>,
  readonly ['stores', string, 'orders', 'list', ListQuery<'listOrders'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'orders', 'list', query] as const,
    queryFn: ({ signal }) => api.listOrders({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

export function orderQuery(
  api: AdminApi,
  storeId: string,
  orderId: string,
): AdminQuery<Order, readonly ['stores', string, 'orders', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'orders', orderId] as const,
    queryFn: ({ signal }) => api.getOrder({ params: { storeId, orderId } }, { signal }),
    // What the provider has not answered yet, a refund or a held payment, is watched until it has.
    refetchInterval: ({ state }) =>
      state.data?.refunds.some(({ status }) => status === 'pending') === true ||
      (state.data?.paymentAction ?? null) !== null
        ? 2_000
        : false,
  });
}

/** A draft order (ORD-008). */
export function draftOrderQuery(
  api: AdminApi,
  storeId: string,
  draftOrderId: string,
): AdminQuery<DraftOrder, readonly ['stores', string, 'draft-orders', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'draft-orders', draftOrderId] as const,
    queryFn: ({ signal }) => api.getDraftOrder({ params: { storeId, draftOrderId } }, { signal }),
  });
}

/** A page of the store's customers (CUS-001). */
export function customersQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listCustomers'>,
): AdminQuery<
  Answer<'listCustomers'>,
  readonly ['stores', string, 'customers', 'list', ListQuery<'listCustomers'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'customers', 'list', query] as const,
    queryFn: ({ signal }) => api.listCustomers({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

export function customerQuery(
  api: AdminApi,
  storeId: string,
  customerId: string,
): AdminQuery<Customer, readonly ['stores', string, 'customers', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'customers', customerId] as const,
    queryFn: ({ signal }) => api.getCustomer({ params: { storeId, customerId } }, { signal }),
  });
}

export type CustomerEvent = Answer<'listCustomerEvents'>['data'][number];

export type Segment = Answer<'getSegment'>;

/** A page of the store's customer segments (CUS-004). */
export function segmentsQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listSegments'>,
): AdminQuery<
  Answer<'listSegments'>,
  readonly ['stores', string, 'segments', 'list', ListQuery<'listSegments'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'segments', 'list', query] as const,
    queryFn: ({ signal }) => api.listSegments({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

export function segmentQuery(
  api: AdminApi,
  storeId: string,
  segmentId: string,
): AdminQuery<Segment, readonly ['stores', string, 'segments', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'segments', segmentId] as const,
    queryFn: ({ signal }) => api.getSegment({ params: { storeId, segmentId } }, { signal }),
  });
}

export function locationsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listLocations'>, readonly ['stores', string, 'locations']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'locations'] as const,
    queryFn: ({ signal }) =>
      api.listLocations({ params: { storeId }, query: { limit: 100 } }, { signal }),
    staleTime: 5 * 60_000,
  });
}

export function inventoryLevelsQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listInventoryLevels'>,
): AdminQuery<
  Answer<'listInventoryLevels'>,
  readonly ['stores', string, 'inventory', 'levels', ListQuery<'listInventoryLevels'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'inventory', 'levels', query] as const,
    queryFn: ({ signal }) => api.listInventoryLevels({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

export function mediaListQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listMedia'>,
): AdminQuery<
  Answer<'listMedia'>,
  readonly ['stores', string, 'media', 'list', ListQuery<'listMedia'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'media', 'list', query] as const,
    queryFn: ({ signal }) => api.listMedia({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

/** How often the job list asks again while a job is queued or running. */
const BULK_POLL_MS = 2_000;

/** Whether a job may still change: the job list follows it until it has ended. */
export function isBulkJobActive(job: Pick<BulkJob, 'status'>): boolean {
  return job.status === 'awaiting_file' || job.status === 'queued' || job.status === 'running';
}

/** A page of the store's imports and exports, newest first (CAT-008, INV-006). */
export function bulkJobsQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listBulkJobs'>,
): AdminQuery<
  Answer<'listBulkJobs'>,
  readonly ['stores', string, 'bulk-jobs', 'list', ListQuery<'listBulkJobs'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'bulk-jobs', 'list', query] as const,
    queryFn: ({ signal }) => api.listBulkJobs({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
    // Jobs run in the background: the list follows them while any is queued or running.
    refetchInterval: ({ state }) =>
      state.data?.data.some((job) => job.status === 'queued' || job.status === 'running') === true
        ? BULK_POLL_MS
        : false,
  });
}

/** One job, followed until it has ended (the import wizard's check). */
export function bulkJobQuery(
  api: AdminApi,
  storeId: string,
  jobId: string,
): AdminQuery<BulkJob, readonly ['stores', string, 'bulk-jobs', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'bulk-jobs', jobId] as const,
    queryFn: ({ signal }) => api.getBulkJob({ params: { storeId, jobId } }, { signal }),
    refetchInterval: ({ state }) =>
      state.data === undefined || isBulkJobActive(state.data) ? BULK_POLL_MS : false,
  });
}

/** Whether the store takes real money (PAY-006). */
export function paymentModeQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getPaymentMode'>, readonly ['stores', string, 'payment-mode']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'payment-mode'] as const,
    queryFn: ({ signal }) => api.getPaymentMode({ params: { storeId } }, { signal }),
  });
}

/** Every policy, and whether it is written (CNT-005). */
export function policiesQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listPolicies'>, readonly ['stores', string, 'policies', 'list']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'policies', 'list'] as const,
    queryFn: ({ signal }) => api.listPolicies({ params: { storeId } }, { signal }),
  });
}

export type Policy = Answer<'getPolicy'>;

export function policyQuery(
  api: AdminApi,
  storeId: string,
  policyType: PolicyType,
): AdminQuery<Policy, readonly ['stores', string, 'policies', PolicyType]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'policies', policyType] as const,
    queryFn: ({ signal }) => api.getPolicy({ params: { storeId, policyType } }, { signal }),
  });
}

/** Every menu of the store (CNT-001): at most 50, so one page holds them. */
export function menusQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listMenus'>, readonly ['stores', string, 'menus', 'list']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'menus', 'list'] as const,
    queryFn: ({ signal }) =>
      api.listMenus({ params: { storeId }, query: { limit: 100 } }, { signal }),
  });
}

export function menuQuery(
  api: AdminApi,
  storeId: string,
  menuId: string,
): AdminQuery<Menu, readonly ['stores', string, 'menus', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'menus', menuId] as const,
    queryFn: ({ signal }) => api.getMenu({ params: { storeId, menuId } }, { signal }),
  });
}

/** A page of the store's own text (CNT-002). */
export type Page = Answer<'getPage'>;
export type Blog = Answer<'getBlog'>;
export type Article = Answer<'getArticle'>;

export function pagesQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listPages'>,
): AdminQuery<
  Answer<'listPages'>,
  readonly ['stores', string, 'pages', 'list', ListQuery<'listPages'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'pages', 'list', query] as const,
    queryFn: ({ signal }) => api.listPages({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

export function pageQuery(
  api: AdminApi,
  storeId: string,
  pageId: string,
): AdminQuery<Page, readonly ['stores', string, 'pages', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'pages', pageId] as const,
    queryFn: ({ signal }) => api.getPage({ params: { storeId, pageId } }, { signal }),
  });
}

/** Every blog of the store: there are few. */
export function blogsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listBlogs'>, readonly ['stores', string, 'blogs', 'list']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'blogs', 'list'] as const,
    queryFn: ({ signal }) => api.listBlogs({ params: { storeId } }, { signal }),
  });
}

export function blogQuery(
  api: AdminApi,
  storeId: string,
  blogId: string,
): AdminQuery<Blog, readonly ['stores', string, 'blogs', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'blogs', blogId] as const,
    queryFn: ({ signal }) => api.getBlog({ params: { storeId, blogId } }, { signal }),
  });
}

export function articlesQuery(
  api: AdminApi,
  storeId: string,
  blogId: string,
  query: ListQuery<'listArticles'>,
): AdminQuery<
  Answer<'listArticles'>,
  readonly ['stores', string, 'blogs', string, 'articles', 'list', ListQuery<'listArticles'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'blogs', blogId, 'articles', 'list', query] as const,
    queryFn: ({ signal }) => api.listArticles({ params: { storeId, blogId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

export function articleQuery(
  api: AdminApi,
  storeId: string,
  { blogId, articleId }: { readonly blogId: string; readonly articleId: string },
): AdminQuery<Article, readonly ['stores', string, 'blogs', string, 'articles', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'blogs', blogId, 'articles', articleId] as const,
    queryFn: ({ signal }) => api.getArticle({ params: { storeId, blogId, articleId } }, { signal }),
  });
}

export type Domain = Answer<'getDomain'>;

export function senderAddressQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'getSenderAddress'>, readonly ['stores', string, 'sender-address']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'sender-address'] as const,
    queryFn: ({ signal }) => api.getSenderAddress({ params: { storeId } }, { signal }),
  });
}

/** While a domain waits for its records or its certificate, the worker looks every minute. */
const DOMAINS_AGAIN_MS = 5_000;

export function domainsQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listDomains'>, readonly ['stores', string, 'domains']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'domains'] as const,
    queryFn: ({ signal }) => api.listDomains({ params: { storeId } }, { signal }),
    refetchInterval: ({ state }) =>
      (state.data?.data.some(
        ({ status, certificate }) =>
          status === 'pending' || (status === 'verified' && certificate !== 'active'),
      ) ?? false)
        ? DOMAINS_AGAIN_MS
        : false,
  });
}

export function redirectsQuery(
  api: AdminApi,
  storeId: string,
  query: ListQuery<'listRedirects'>,
): AdminQuery<
  Answer<'listRedirects'>,
  readonly ['stores', string, 'redirects', ListQuery<'listRedirects'>]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'redirects', query] as const,
    queryFn: ({ signal }) => api.listRedirects({ params: { storeId }, query }, { signal }),
    placeholderData: (previous) => previous,
  });
}

/** The store's theme library (THM-009): a handful of themes, so one page holds them. */
export function themesQuery(
  api: AdminApi,
  storeId: string,
): AdminQuery<Answer<'listThemes'>, readonly ['stores', string, 'themes', 'list']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'themes', 'list'] as const,
    queryFn: ({ signal }) =>
      api.listThemes({ params: { storeId }, query: { limit: 100 } }, { signal }),
  });
}

export function themeQuery(
  api: AdminApi,
  storeId: string,
  themeId: string,
): AdminQuery<ThemeInstance, readonly ['stores', string, 'themes', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'themes', themeId] as const,
    queryFn: ({ signal }) => api.getTheme({ params: { storeId, themeId } }, { signal }),
  });
}

export function themeSettingsQuery(
  api: AdminApi,
  storeId: string,
  themeId: string,
): AdminQuery<
  Answer<'getThemeSettings'>,
  readonly ['stores', string, 'themes', string, 'settings']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'themes', themeId, 'settings'] as const,
    queryFn: ({ signal }) => api.getThemeSettings({ params: { storeId, themeId } }, { signal }),
  });
}

/** The templates and section groups the theme has. */
export function themeTemplatesQuery(
  api: AdminApi,
  storeId: string,
  themeId: string,
): AdminQuery<
  Answer<'listThemeTemplates'>,
  readonly ['stores', string, 'themes', string, 'template-list']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'themes', themeId, 'template-list'] as const,
    queryFn: ({ signal }) => api.listThemeTemplates({ params: { storeId, themeId } }, { signal }),
  });
}

/** A template or section group of the theme, with its unpublished changes. */
export function themeTemplateQuery(
  api: AdminApi,
  storeId: string,
  themeId: string,
  key: string,
): AdminQuery<
  Answer<'getThemeTemplate'>,
  readonly ['stores', string, 'themes', string, 'templates', string]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'themes', themeId, 'templates', key] as const,
    queryFn: ({ signal }) =>
      api.getThemeTemplate({ params: { storeId, themeId, key } }, { signal }),
  });
}

/** The themes a store can add to its library. */
export function themeCatalogQuery(
  api: AdminApi,
  storeId: string,
  locale: string,
): AdminQuery<Answer<'getThemeCatalog'>, readonly ['stores', string, 'theme-catalog', string]> {
  return queryOptions({
    queryKey: ['stores', storeId, 'theme-catalog', locale] as const,
    queryFn: ({ signal }) =>
      api.getThemeCatalog({ params: { storeId }, query: { locale } }, { signal }),
  });
}

/** What publishing the theme would change now: never an answer of a moment ago. */
export function themeChangesQuery(
  api: AdminApi,
  storeId: string,
  themeId: string,
): AdminQuery<Answer<'getThemeChanges'>, readonly ['stores', string, 'themes', string, 'changes']> {
  return queryOptions({
    queryKey: ['stores', storeId, 'themes', themeId, 'changes'] as const,
    queryFn: ({ signal }) => api.getThemeChanges({ params: { storeId, themeId } }, { signal }),
    staleTime: 0,
    gcTime: 0,
  });
}

/** The theme's preview links that still open it. */
export function previewLinksQuery(
  api: AdminApi,
  storeId: string,
  themeId: string,
): AdminQuery<
  Answer<'listPreviewLinks'>,
  readonly ['stores', string, 'themes', string, 'preview-links']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'themes', themeId, 'preview-links'] as const,
    queryFn: ({ signal }) => api.listPreviewLinks({ params: { storeId, themeId } }, { signal }),
    staleTime: 0,
  });
}

/** Who else has the theme open, asked as often as an open editor says that it is. */
export function themePresenceQuery(
  api: AdminApi,
  storeId: string,
  themeId: string,
): AdminQuery<
  Answer<'announceThemePresence'>,
  readonly ['stores', string, 'themes', string, 'presence']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'themes', themeId, 'presence'] as const,
    queryFn: ({ signal }) =>
      api.announceThemePresence({ params: { storeId, themeId } }, { signal }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: THEME_PRESENCE.everySeconds * 1_000,
  });
}

/** How long a preview session is used before the next: ten minutes less than it is valid. */
const PREVIEW_SESSION_MS = 50 * 60_000;

/** The token that opens the theme in the editor's preview (storefront §11), renewed in time. */
export function themePreviewQuery(
  api: AdminApi,
  storeId: string,
  themeId: string,
): AdminQuery<
  Answer<'createThemePreviewSession'>,
  readonly ['stores', string, 'themes', string, 'preview-session']
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'themes', themeId, 'preview-session'] as const,
    queryFn: ({ signal }) =>
      api.createThemePreviewSession({ params: { storeId, themeId } }, { signal }),
    staleTime: PREVIEW_SESSION_MS,
    refetchInterval: PREVIEW_SESSION_MS,
  });
}

/** A theme's schemas and their text in the admin's language; they change only with its version. */
export function themeManifestQuery(
  api: AdminApi,
  storeId: string,
  themeId: string,
  locale: string,
): AdminQuery<
  ThemeManifestAnswer,
  readonly ['stores', string, 'themes', string, 'manifest', string]
> {
  return queryOptions({
    queryKey: ['stores', storeId, 'themes', themeId, 'manifest', locale] as const,
    queryFn: ({ signal }) =>
      api.getThemeManifest({ params: { storeId, themeId }, query: { locale } }, { signal }),
    staleTime: 5 * 60_000,
  });
}
