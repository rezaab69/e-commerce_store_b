import { ABANDONED_CHECKOUT_ROUTES } from './abandoned-checkouts.ts';
import { ANALYTICS_ROUTES, STOREFRONT_EVENT_ROUTES } from './analytics.ts';
import {
  PRODUCT_FEED_ROUTES,
  STOREFRONT_TRACKING_ROUTES,
  TRACKING_SETTINGS_ROUTES,
} from './tracking.ts';
import { ANNOUNCEMENT_ROUTES, CONSOLE_ANNOUNCEMENT_ROUTES } from './announcements.ts';
import { API_TOKEN_ROUTES } from './api-tokens.ts';
import { AUTH_ROUTES } from './auth.ts';
import { BULK_ROUTES } from './bulk.ts';
import { CART_ROUTES } from './carts.ts';
import { CART_SHIPPING_ROUTES, CHECKOUT_ROUTES, STOREFRONT_ORDER_ROUTES } from './checkout.ts';
import { CATALOG_ROUTES } from './catalog.ts';
import { COLLECTION_ROUTES } from './collections.ts';
import { CUSTOMER_ROUTES, EMAIL_PREFERENCE_ROUTES, SHOPPER_ACCOUNT_ROUTES } from './customers.ts';
import { DRAFT_ORDER_ROUTES } from './draft-orders.ts';
import { DISCOUNT_ROUTES } from './discounts.ts';
import { SAVED_SECTION_ROUTES } from './saved-sections.ts';
import { SAVED_VIEW_ROUTES } from './saved-views.ts';
import { INVENTORY_ROUTES } from './inventory.ts';
import { INVOICE_SETTINGS_ROUTES, ORDER_DOCUMENT_ROUTES } from './invoices.ts';
import { LAUNCH_ROUTES } from './launch.ts';
import { MEDIA_ROUTES } from './media.ts';
import { MENU_ROUTES } from './menus.ts';
import { METAFIELD_ROUTES } from './metafields.ts';
import { NOTIFICATION_ROUTES } from './notifications.ts';
import { ORDER_ROUTES, SHOPPER_ORDER_ROUTES } from './orders.ts';
import { PAGE_ROUTES } from './pages.ts';
import { PAYMENT_ROUTES } from './payments.ts';
import { POLICY_ROUTES } from './policies.ts';
import { PUBLISHABLE_KEY_ROUTES } from './publishable-keys.ts';
import { DOMAIN_ROUTES } from './domains.ts';
import { TRUST_ROUTES } from './trust.ts';
import { REDIRECT_ROUTES } from './redirects.ts';
import { REVIEW_ROUTES, REVIEW_SETTINGS_ROUTES, SHOPPER_REVIEW_ROUTES } from './reviews.ts';
import { SAMPLE_DATA_ROUTES } from './sample-data.ts';
import { SEGMENT_ROUTES } from './segments.ts';
import type { RouteContract } from './route.ts';
import { SETTINGS_ROUTES } from './settings.ts';
import { SITE_ROUTES } from './site.ts';
import { SHIPPING_ROUTES } from './shipping.ts';
import { STAFF_ROUTES } from './staff.ts';
import { STOREFRONT_FORM_ROUTES, STOREFRONT_ROUTES } from './storefront.ts';
import { SYSTEM_ROUTES } from './system.ts';
import { TAX_ROUTES } from './taxes.ts';
import { TENANCY_ROUTES } from './tenancy.ts';
import { THEME_REVIEW_ROUTES, THEME_SUBMISSION_ROUTES } from './theme-submissions.ts';
import { THEME_ROUTES } from './themes.ts';
import { USAGE_ROUTES } from './usage.ts';
import { AUDIT_ROUTES } from './audit.ts';
import { LEGAL_ROUTES } from './legal.ts';
import { BILLING_ROUTES } from './billing.ts';
import { CONSOLE_ACCOUNT_ROUTES } from './console-account.ts';
import { CONSOLE_ROUTES } from './console.ts';
import { CONSOLE_WAITLIST_ROUTES, WAITLIST_ROUTES } from './waitlist.ts';
import { WEBHOOK_ROUTES } from './webhooks.ts';
import { APP_LISTING_ROUTES, APP_REVIEW_ROUTES } from './app-listings.ts';
import { APP_ROUTES } from './apps.ts';
import { OAUTH_ROUTES } from './oauth.ts';

/**
 * Every route of every surface. The API binds exactly one handler to each, and fails to start
 * otherwise (API design §3). A new contract module adds its routes here.
 */
export const ROUTE_CONTRACTS: readonly RouteContract[] = Object.freeze([
  ...SYSTEM_ROUTES,
  ...AUTH_ROUTES,
  ...TENANCY_ROUTES,
  ...STAFF_ROUTES,
  ...SETTINGS_ROUTES,
  ...MEDIA_ROUTES,
  ...CATALOG_ROUTES,
  ...INVENTORY_ROUTES,
  ...COLLECTION_ROUTES,
  ...BULK_ROUTES,
  ...THEME_ROUTES,
  ...THEME_SUBMISSION_ROUTES,
  ...APP_LISTING_ROUTES,
  ...MENU_ROUTES,
  ...POLICY_ROUTES,
  ...PAGE_ROUTES,
  ...REDIRECT_ROUTES,
  ...DOMAIN_ROUTES,
  ...SAMPLE_DATA_ROUTES,
  ...LAUNCH_ROUTES,
  ...USAGE_ROUTES,
  ...BILLING_ROUTES,
  ...AUDIT_ROUTES,
  ...LEGAL_ROUTES,
  ...TRUST_ROUTES,
  ...SITE_ROUTES,
  ...ANNOUNCEMENT_ROUTES,
  ...WAITLIST_ROUTES,
  ...PUBLISHABLE_KEY_ROUTES,
  ...API_TOKEN_ROUTES,
  ...WEBHOOK_ROUTES,
  ...APP_ROUTES,
  ...OAUTH_ROUTES,
  ...STOREFRONT_ROUTES,
  ...STOREFRONT_FORM_ROUTES,
  ...CART_ROUTES,
  ...CART_SHIPPING_ROUTES,
  ...CHECKOUT_ROUTES,
  ...STOREFRONT_ORDER_ROUTES,
  ...CUSTOMER_ROUTES,
  ...SEGMENT_ROUTES,
  ...SHOPPER_ACCOUNT_ROUTES,
  ...EMAIL_PREFERENCE_ROUTES,
  ...SHIPPING_ROUTES,
  ...TAX_ROUTES,
  ...DISCOUNT_ROUTES,
  ...SAVED_VIEW_ROUTES,
  ...SAVED_SECTION_ROUTES,
  ...PAYMENT_ROUTES,
  ...ORDER_ROUTES,
  ...ORDER_DOCUMENT_ROUTES,
  ...DRAFT_ORDER_ROUTES,
  ...INVOICE_SETTINGS_ROUTES,
  ...SHOPPER_ORDER_ROUTES,
  ...ABANDONED_CHECKOUT_ROUTES,
  ...ANALYTICS_ROUTES,
  ...STOREFRONT_EVENT_ROUTES,
  ...TRACKING_SETTINGS_ROUTES,
  ...PRODUCT_FEED_ROUTES,
  ...STOREFRONT_TRACKING_ROUTES,
  ...NOTIFICATION_ROUTES,
  ...METAFIELD_ROUTES,
  ...REVIEW_ROUTES,
  ...REVIEW_SETTINGS_ROUTES,
  ...SHOPPER_REVIEW_ROUTES,
  ...CONSOLE_ACCOUNT_ROUTES,
  ...CONSOLE_ROUTES,
  ...THEME_REVIEW_ROUTES,
  ...APP_REVIEW_ROUTES,
  ...CONSOLE_ANNOUNCEMENT_ROUTES,
  ...CONSOLE_WAITLIST_ROUTES,
]);
