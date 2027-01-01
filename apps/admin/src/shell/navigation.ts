// The admin's navigation (UX §3), aware of permissions, entitlements and feature flags (P1.8.3):
// an entry the user's role does not allow is not shown; one their plan does not include is shown,
// marked, with an upgrade path at the point of use (UX §5 "Plan limits"); one behind a flag that
// is off is not shown. Entries join with the work packages that build their screens.
import { API_TOKEN_PERMISSIONS, type FeatureKey, type Permission } from '@sb/contracts';

import type { MeStore } from '../api.ts';

type NavigationLabel =
  | 'home'
  | 'orders'
  | 'allOrders'
  | 'abandonedCheckouts'
  | 'draftOrders'
  | 'products'
  | 'allProducts'
  | 'collections'
  | 'inventory'
  | 'reviews'
  | 'importsAndExports'
  | 'customers'
  | 'allCustomers'
  | 'segments'
  | 'subscribers'
  | 'discounts'
  | 'analytics'
  | 'analyticsDashboard'
  | 'analyticsReports'
  | 'content'
  | 'mediaLibrary'
  | 'menus'
  | 'pages'
  | 'blogs'
  | 'redirects'
  | 'onlineStore'
  | 'themes'
  | 'domains'
  | 'preferences'
  | 'apps'
  | 'settings'
  | 'settingsGeneral'
  | 'settingsPlan'
  | 'settingsStaff'
  | 'settingsLocations'
  | 'settingsCustomerAccounts'
  | 'settingsCheckout'
  | 'settingsCustomData'
  | 'settingsInvoices'
  | 'settingsNotifications'
  | 'settingsPayments'
  | 'settingsPolicies'
  | 'settingsReviews'
  | 'settingsShipping'
  | 'settingsTaxes'
  | 'settingsTracking'
  | 'settingsAuditLog'
  | 'settingsApiTokens'
  | 'settingsWebhooks'
  | 'settingsApps';

/**
 * What lets somebody open an app at all: an app is open to those who may do all that it may (P8-WP3),
 * and to see the store's name is nothing an app is made for.
 */
const OPENS_AN_APP = API_TOKEN_PERMISSIONS.filter((permission) => permission !== 'store:read');

export type NavigationPath =
  | '/stores/$storeId'
  | '/stores/$storeId/orders'
  | '/stores/$storeId/orders/abandoned'
  | '/stores/$storeId/orders/drafts'
  | '/stores/$storeId/products'
  | '/stores/$storeId/collections'
  | '/stores/$storeId/inventory'
  | '/stores/$storeId/reviews'
  | '/stores/$storeId/bulk-jobs'
  | '/stores/$storeId/customers'
  | '/stores/$storeId/customers/subscribers'
  | '/stores/$storeId/segments'
  | '/stores/$storeId/discounts'
  | '/stores/$storeId/analytics'
  | '/stores/$storeId/analytics/reports'
  | '/stores/$storeId/content/media'
  | '/stores/$storeId/content/menus'
  | '/stores/$storeId/content/pages'
  | '/stores/$storeId/content/blogs'
  | '/stores/$storeId/content/redirects'
  | '/stores/$storeId/online-store/themes'
  | '/stores/$storeId/online-store/domains'
  | '/stores/$storeId/online-store/preferences'
  | '/stores/$storeId/marketplace'
  | '/stores/$storeId/settings'
  | '/stores/$storeId/settings/general'
  | '/stores/$storeId/settings/plan'
  | '/stores/$storeId/settings/staff'
  | '/stores/$storeId/settings/locations'
  | '/stores/$storeId/settings/customer-accounts'
  | '/stores/$storeId/settings/checkout'
  | '/stores/$storeId/settings/custom-data'
  | '/stores/$storeId/settings/invoices'
  | '/stores/$storeId/settings/notifications'
  | '/stores/$storeId/settings/payments'
  | '/stores/$storeId/settings/policies'
  | '/stores/$storeId/settings/reviews'
  | '/stores/$storeId/settings/shipping'
  | '/stores/$storeId/settings/taxes'
  | '/stores/$storeId/settings/tracking'
  | '/stores/$storeId/settings/audit-log'
  | '/stores/$storeId/settings/api-tokens'
  | '/stores/$storeId/settings/webhooks'
  | '/stores/$storeId/settings/apps';

export interface NavigationEntry {
  readonly label: NavigationLabel;
  readonly to: NavigationPath;
  /** Shown only to a role with this permission, or with any of several. */
  readonly permission: Permission | readonly Permission[];
  /** Marked as outside the plan unless the store's plan includes it. */
  readonly entitlement?: FeatureKey;
  /** Shown only while this feature flag is on in the store. */
  readonly flag?: string;
  readonly children?: readonly NavigationEntry[];
}

export interface VisibleEntry {
  readonly label: NavigationLabel;
  readonly to: NavigationPath;
  /** The store's plan does not include it: shown, marked, and explained where it is used. */
  readonly locked: boolean;
  readonly children: readonly VisibleEntry[];
}

/**
 * UX §3 as far as it is built: Home; Orders with All orders, Drafts and Abandoned checkouts; Products with
 * All products, Collections, Inventory, Reviews and Imports & exports; Customers with All customers, Segments
 * and Subscribers; Discounts; Analytics with the Dashboard and Reports; Content with Pages, Blogs,
 * Menus, the Media library and Redirects; Online store with Themes, Domains and Preferences;
 * Apps;
 * Settings with General, Plan, Staff & permissions, Locations, Customer accounts, Checkout, Invoices,
 * Notifications, Payments, Shipping & delivery, Taxes, Tracking & consent, Reviews, Custom data,
 * Policies and the Audit log.
 */
const NAVIGATION: readonly NavigationEntry[] = [
  { label: 'home', to: '/stores/$storeId', permission: 'store:read' },
  {
    label: 'orders',
    to: '/stores/$storeId/orders',
    permission: 'orders:read',
    children: [
      { label: 'allOrders', to: '/stores/$storeId/orders', permission: 'orders:read' },
      {
        label: 'draftOrders',
        to: '/stores/$storeId/orders/drafts',
        permission: 'orders:read',
      },
      {
        label: 'abandonedCheckouts',
        to: '/stores/$storeId/orders/abandoned',
        permission: 'orders:read',
      },
    ],
  },
  {
    label: 'products',
    to: '/stores/$storeId/products',
    permission: 'products:read',
    children: [
      { label: 'allProducts', to: '/stores/$storeId/products', permission: 'products:read' },
      { label: 'collections', to: '/stores/$storeId/collections', permission: 'collections:read' },
      { label: 'inventory', to: '/stores/$storeId/inventory', permission: 'inventory:read' },
      { label: 'reviews', to: '/stores/$storeId/reviews', permission: 'products:read' },
      {
        label: 'importsAndExports',
        to: '/stores/$storeId/bulk-jobs',
        permission: 'products:read',
      },
    ],
  },
  {
    label: 'customers',
    to: '/stores/$storeId/customers',
    permission: 'customers:read',
    children: [
      { label: 'allCustomers', to: '/stores/$storeId/customers', permission: 'customers:read' },
      { label: 'segments', to: '/stores/$storeId/segments', permission: 'customers:read' },
      {
        label: 'subscribers',
        to: '/stores/$storeId/customers/subscribers',
        permission: 'customers:read',
      },
    ],
  },
  { label: 'discounts', to: '/stores/$storeId/discounts', permission: 'discounts:read' },
  {
    label: 'analytics',
    to: '/stores/$storeId/analytics',
    permission: 'analytics:read',
    children: [
      {
        label: 'analyticsDashboard',
        to: '/stores/$storeId/analytics',
        permission: 'analytics:read',
      },
      {
        label: 'analyticsReports',
        to: '/stores/$storeId/analytics/reports',
        permission: 'analytics:read',
        entitlement: 'analytics.reports',
      },
    ],
  },
  {
    label: 'content',
    to: '/stores/$storeId/content/pages',
    permission: ['content:read', 'media:read'],
    children: [
      { label: 'pages', to: '/stores/$storeId/content/pages', permission: 'content:read' },
      { label: 'blogs', to: '/stores/$storeId/content/blogs', permission: 'content:read' },
      { label: 'menus', to: '/stores/$storeId/content/menus', permission: 'content:read' },
      { label: 'mediaLibrary', to: '/stores/$storeId/content/media', permission: 'media:read' },
      { label: 'redirects', to: '/stores/$storeId/content/redirects', permission: 'content:read' },
    ],
  },
  {
    label: 'onlineStore',
    to: '/stores/$storeId/online-store/themes',
    permission: ['themes:read', 'domains:manage', 'settings:read'],
    children: [
      {
        label: 'themes',
        to: '/stores/$storeId/online-store/themes',
        permission: 'themes:read',
      },
      {
        label: 'domains',
        to: '/stores/$storeId/online-store/domains',
        permission: 'domains:manage',
      },
      {
        label: 'preferences',
        to: '/stores/$storeId/online-store/preferences',
        permission: 'settings:read',
      },
    ],
  },
  { label: 'apps', to: '/stores/$storeId/marketplace', permission: 'apps:manage' },
  {
    label: 'settings',
    to: '/stores/$storeId/settings',
    permission: 'store:read',
    children: [
      {
        label: 'settingsGeneral',
        to: '/stores/$storeId/settings/general',
        permission: 'settings:read',
      },
      { label: 'settingsPlan', to: '/stores/$storeId/settings/plan', permission: 'settings:read' },
      { label: 'settingsStaff', to: '/stores/$storeId/settings/staff', permission: 'staff:manage' },
      {
        label: 'settingsLocations',
        to: '/stores/$storeId/settings/locations',
        permission: 'inventory:read',
      },
      {
        label: 'settingsCustomerAccounts',
        to: '/stores/$storeId/settings/customer-accounts',
        permission: 'settings:read',
      },
      {
        label: 'settingsCheckout',
        to: '/stores/$storeId/settings/checkout',
        permission: 'settings:read',
      },
      {
        label: 'settingsInvoices',
        to: '/stores/$storeId/settings/invoices',
        permission: 'settings:read',
      },
      {
        label: 'settingsNotifications',
        to: '/stores/$storeId/settings/notifications',
        // Whoever sees orders chooses there what they are told about.
        permission: ['settings:read', 'orders:read'],
      },
      {
        label: 'settingsPayments',
        to: '/stores/$storeId/settings/payments',
        permission: 'payments:manage',
      },
      {
        label: 'settingsShipping',
        to: '/stores/$storeId/settings/shipping',
        permission: 'settings:read',
      },
      {
        label: 'settingsTaxes',
        to: '/stores/$storeId/settings/taxes',
        permission: 'settings:read',
      },
      {
        label: 'settingsTracking',
        to: '/stores/$storeId/settings/tracking',
        permission: 'settings:read',
      },
      {
        label: 'settingsReviews',
        to: '/stores/$storeId/settings/reviews',
        permission: 'settings:read',
      },
      {
        label: 'settingsCustomData',
        to: '/stores/$storeId/settings/custom-data',
        permission: 'settings:read',
      },
      {
        label: 'settingsPolicies',
        to: '/stores/$storeId/settings/policies',
        permission: 'content:read',
      },
      {
        label: 'settingsAuditLog',
        to: '/stores/$storeId/settings/audit-log',
        permission: 'audit:read',
      },
      {
        label: 'settingsApps',
        to: '/stores/$storeId/settings/apps',
        permission: OPENS_AN_APP,
      },
      {
        label: 'settingsApiTokens',
        to: '/stores/$storeId/settings/api-tokens',
        permission: 'apps:manage',
      },
      {
        label: 'settingsWebhooks',
        to: '/stores/$storeId/settings/webhooks',
        permission: 'apps:manage',
      },
    ],
  },
];

function allows(store: MeStore, entry: NavigationEntry): boolean {
  const { permission } = entry;
  const permissions = typeof permission === 'string' ? [permission] : permission;
  if (!permissions.some((each) => can(store, each))) return false;
  return entry.flag === undefined || store.flags[entry.flag] === true;
}

/**
 * The entries `store`'s user sees. A group whose children are all hidden is hidden too, so that
 * no entry leads to an empty page.
 */
export function visibleNavigation(
  store: MeStore,
  entries: readonly NavigationEntry[] = NAVIGATION,
): readonly VisibleEntry[] {
  const visible: VisibleEntry[] = [];
  for (const entry of entries) {
    if (!allows(store, entry)) continue;
    const children = visibleNavigation(store, entry.children ?? []);
    if (entry.children !== undefined && children.length === 0) continue;
    const locked = entry.entitlement !== undefined && !store.entitlements[entry.entitlement];
    // A group leads to its first screen, or to another when the role does not allow that one.
    const leadsToChild = entry.children?.some(({ to }) => to === entry.to) ?? false;
    const first = children[0];
    const to =
      leadsToChild && first !== undefined && !children.some((child) => child.to === entry.to)
        ? first.to
        : entry.to;
    visible.push({ label: entry.label, to, locked, children });
  }
  return visible;
}

/** Whether the user may do this in the store (`GET /me`); the API checks again. */
export function can(store: MeStore, permission: Permission): boolean {
  return store.permissions.includes(permission);
}

/** Screens that belong to an entry without lying below its address. */
const BELONGS: Readonly<Record<string, NavigationPath>> = {
  '/stores/$storeId/online-store/theme-catalog': '/stores/$storeId/online-store/themes',
};

/**
 * The address of the entry the page at `pathname` belongs to: the longest one that it is or lies
 * below, so that an order belongs to the orders. Home is only itself, as every page lies below it.
 */
export function currentEntry(
  entries: readonly VisibleEntry[],
  storeId: string,
  pathname: string,
): NavigationPath | null {
  const isAt = (path: string, exact = false) => {
    const address = path.replace('$storeId', storeId);
    return pathname === address || (!exact && pathname.startsWith(`${address}/`));
  };
  const paths = entries.flatMap((entry) => [entry.to, ...entry.children.map(({ to }) => to)]);
  const other = Object.entries(BELONGS).find(([path]) => isAt(path))?.[1];
  if (other !== undefined && paths.includes(other)) return other;
  return paths
    .filter((path) => isAt(path, path === '/stores/$storeId'))
    .reduce<NavigationPath | null>(
      (longest, path) => (longest === null || path.length > longest.length ? path : longest),
      null,
    );
}
