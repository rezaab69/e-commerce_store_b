import { afterEach, describe, expect, it } from 'vitest';

import { storeOfMe } from '../../test/fake-api.ts';
import { lastStore, rememberStore } from './last-store.ts';
import { can, type NavigationEntry, visibleNavigation } from './navigation.ts';

const labels = (entries: ReturnType<typeof visibleNavigation>) =>
  entries.map(({ label, locked, children }) => ({
    label,
    locked,
    children: children.map((child) => child.label),
  }));

describe('visibleNavigation', () => {
  it('shows an owner everything that is built', () => {
    expect(labels(visibleNavigation(storeOfMe()))).toEqual([
      { label: 'home', locked: false, children: [] },
      {
        label: 'orders',
        locked: false,
        children: ['allOrders', 'draftOrders', 'abandonedCheckouts'],
      },
      {
        label: 'products',
        locked: false,
        children: ['allProducts', 'collections', 'inventory', 'reviews', 'importsAndExports'],
      },
      {
        label: 'customers',
        locked: false,
        children: ['allCustomers', 'segments', 'subscribers'],
      },
      { label: 'discounts', locked: false, children: [] },
      {
        label: 'analytics',
        locked: false,
        children: ['analyticsDashboard', 'analyticsReports'],
      },
      {
        label: 'content',
        locked: false,
        children: ['pages', 'blogs', 'menus', 'mediaLibrary', 'redirects'],
      },
      { label: 'onlineStore', locked: false, children: ['themes', 'domains', 'preferences'] },
      { label: 'apps', locked: false, children: [] },
      {
        label: 'settings',
        locked: false,
        children: [
          'settingsGeneral',
          'settingsPlan',
          'settingsStaff',
          'settingsLocations',
          'settingsCustomerAccounts',
          'settingsCheckout',
          'settingsInvoices',
          'settingsNotifications',
          'settingsPayments',
          'settingsShipping',
          'settingsTaxes',
          'settingsTracking',
          'settingsReviews',
          'settingsCustomData',
          'settingsPolicies',
          'settingsAuditLog',
          'settingsApps',
          'settingsApiTokens',
          'settingsWebhooks',
        ],
      },
    ]);
  });

  it('hides what the role does not allow, and a group left empty', () => {
    const analyst = storeOfMe({ permissions: ['store:read'] });
    expect(labels(visibleNavigation(analyst))).toEqual([
      { label: 'home', locked: false, children: [] },
    ]);
    const designer = storeOfMe({
      permissions: ['store:read', 'media:read', 'content:read', 'themes:read'],
    });
    expect(labels(visibleNavigation(designer)).slice(1)).toEqual([
      {
        label: 'content',
        locked: false,
        children: ['pages', 'blogs', 'menus', 'mediaLibrary', 'redirects'],
      },
      { label: 'onlineStore', locked: false, children: ['themes'] },
      // The policies are content, which this role writes (CNT-005).
      { label: 'settings', locked: false, children: ['settingsPolicies', 'settingsApps'] },
    ]);
    const settingsOnly = storeOfMe({ permissions: ['store:read', 'settings:read'] });
    expect(labels(visibleNavigation(settingsOnly))[1]).toEqual({
      label: 'onlineStore',
      locked: false,
      children: ['preferences'],
    });
    expect(labels(visibleNavigation(settingsOnly))[2]).toEqual({
      label: 'settings',
      locked: false,
      children: [
        'settingsGeneral',
        'settingsPlan',
        'settingsCustomerAccounts',
        'settingsCheckout',
        'settingsInvoices',
        'settingsNotifications',
        'settingsShipping',
        'settingsTaxes',
        'settingsTracking',
        'settingsReviews',
        'settingsCustomData',
        'settingsApps',
      ],
    });
  });

  it('leads a group to the first screen the role allows', () => {
    const photographer = storeOfMe({ permissions: ['store:read', 'media:read'] });
    expect(visibleNavigation(photographer)[1]).toMatchObject({
      label: 'content',
      to: '/stores/$storeId/content/media',
    });
  });

  it('hides entries behind a flag that is off, and locks those the plan lacks', () => {
    const entries: readonly NavigationEntry[] = [
      { label: 'home', to: '/stores/$storeId', permission: 'store:read', flag: 'admin.preview' },
      {
        label: 'settings',
        to: '/stores/$storeId/settings',
        permission: 'store:read',
        entitlement: 'analytics.reports',
      },
    ];
    expect(labels(visibleNavigation(storeOfMe(), entries))).toEqual([
      { label: 'settings', locked: true, children: [] },
    ]);
    const upgraded = storeOfMe({
      flags: { 'admin.preview': true },
      entitlements: { ...storeOfMe().entitlements, 'analytics.reports': true },
    });
    expect(labels(visibleNavigation(upgraded, entries))).toEqual([
      { label: 'home', locked: false, children: [] },
      { label: 'settings', locked: false, children: [] },
    ]);
  });

  it('answers whether the role allows an action', () => {
    expect(can(storeOfMe(), 'staff:manage')).toBe(true);
    expect(can(storeOfMe({ permissions: ['store:read'] }), 'staff:manage')).toBe(false);
  });
});

describe('the last store', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('is remembered across visits', () => {
    expect(lastStore()).toBeNull();
    rememberStore('store_1');
    expect(lastStore()).toBe('store_1');
  });
});
