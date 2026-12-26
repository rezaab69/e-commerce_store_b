import { AUTH_ROUTES } from './auth.ts';
import { BULK_ROUTES } from './bulk.ts';
import { CART_ROUTES } from './carts.ts';
import { CART_SHIPPING_ROUTES, CHECKOUT_ROUTES, STOREFRONT_ORDER_ROUTES } from './checkout.ts';
import { CATALOG_ROUTES } from './catalog.ts';
import { COLLECTION_ROUTES } from './collections.ts';
import { CUSTOMER_ROUTES, SHOPPER_ACCOUNT_ROUTES } from './customers.ts';
import { DISCOUNT_ROUTES } from './discounts.ts';
import { INVENTORY_ROUTES } from './inventory.ts';
import { LAUNCH_ROUTES } from './launch.ts';
import { MEDIA_ROUTES } from './media.ts';
import { MENU_ROUTES } from './menus.ts';
import { NOTIFICATION_ROUTES } from './notifications.ts';
import { ORDER_ROUTES, SHOPPER_ORDER_ROUTES } from './orders.ts';
import { PAGE_ROUTES } from './pages.ts';
import { PAYMENT_ROUTES } from './payments.ts';
import { POLICY_ROUTES } from './policies.ts';
import { PUBLISHABLE_KEY_ROUTES } from './publishable-keys.ts';
import { DOMAIN_ROUTES } from './domains.ts';
import { REDIRECT_ROUTES } from './redirects.ts';
import { SAMPLE_DATA_ROUTES } from './sample-data.ts';
import type { RouteContract } from './route.ts';
import { SETTINGS_ROUTES } from './settings.ts';
import { SHIPPING_ROUTES } from './shipping.ts';
import { STAFF_ROUTES } from './staff.ts';
import { STOREFRONT_FORM_ROUTES, STOREFRONT_ROUTES } from './storefront.ts';
import { SYSTEM_ROUTES } from './system.ts';
import { TAX_ROUTES } from './taxes.ts';
import { TENANCY_ROUTES } from './tenancy.ts';
import { THEME_ROUTES } from './themes.ts';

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
  ...MENU_ROUTES,
  ...POLICY_ROUTES,
  ...PAGE_ROUTES,
  ...REDIRECT_ROUTES,
  ...DOMAIN_ROUTES,
  ...SAMPLE_DATA_ROUTES,
  ...LAUNCH_ROUTES,
  ...PUBLISHABLE_KEY_ROUTES,
  ...STOREFRONT_ROUTES,
  ...STOREFRONT_FORM_ROUTES,
  ...CART_ROUTES,
  ...CART_SHIPPING_ROUTES,
  ...CHECKOUT_ROUTES,
  ...STOREFRONT_ORDER_ROUTES,
  ...CUSTOMER_ROUTES,
  ...SHOPPER_ACCOUNT_ROUTES,
  ...SHIPPING_ROUTES,
  ...TAX_ROUTES,
  ...DISCOUNT_ROUTES,
  ...PAYMENT_ROUTES,
  ...ORDER_ROUTES,
  ...SHOPPER_ORDER_ROUTES,
  ...NOTIFICATION_ROUTES,
]);
