// A stand-in for the admin's API client in component tests: each operation is a spy that answers
// from fixtures, and an operation a test does not expect fails loudly. Errors are built as the
// typed client builds them, so that the screens' error handling is what runs.
import { ApiError } from '@sb/api-client';
import { type Problem, ROLE_DEFINITIONS } from '@sb/contracts';
import { applyPatch } from '@sb/core';
import { vi } from 'vitest';

import type { AdminApi, Answer, DraftOrder, Me, MeStore } from '../src/api.ts';

const SUFFIX = '01h455vb4pex5vsknk084sn0';

export const IDS = {
  user: `usr_${SUFFIX}2q`,
  otherUser: `usr_${SUFFIX}3q`,
  organization: `org_${SUFFIX}2q`,
  store: `store_${SUFFIX}2q`,
  otherStore: `store_${SUFFIX}3q`,
  ownerRole: `role_${SUFFIX}2q`,
  adminRole: `role_${SUFFIX}3q`,
  analystRole: `role_${SUFFIX}4q`,
  viewerRole: `role_${SUFFIX}5q`,
  invitation: `inv_${SUFFIX}2q`,
  product: `prod_${SUFFIX}2q`,
  otherProduct: `prod_${SUFFIX}3q`,
  variant: `var_${SUFFIX}2q`,
  otherVariant: `var_${SUFFIX}3q`,
  collection: `col_${SUFFIX}2q`,
  automatedCollection: `col_${SUFFIX}3q`,
  location: `loc_${SUFFIX}2q`,
  media: `med_${SUFFIX}2q`,
  otherMedia: `med_${SUFFIX}3q`,
  job: `job_${SUFFIX}2q`,
  otherJob: `job_${SUFFIX}3q`,
  menu: `menu_${SUFFIX}2q`,
  footerMenu: `menu_${SUFFIX}3q`,
  menuItem: `mi_${SUFFIX}2q`,
  otherMenuItem: `mi_${SUFFIX}3q`,
  childMenuItem: `mi_${SUFFIX}4q`,
  theme: `theme_${SUFFIX}2q`,
  otherTheme: `theme_${SUFFIX}3q`,
  themeInstance: `thi_${SUFFIX}2q`,
  draftThemeInstance: `thi_${SUFFIX}3q`,
  page: `page_${SUFFIX}2q`,
  blog: `blog_${SUFFIX}2q`,
  article: `art_${SUFFIX}2q`,
  redirect: `rdr_${SUFFIX}2q`,
  domain: `dom_${SUFFIX}2q`,
  otherDomain: `dom_${SUFFIX}3q`,
} as const;

const OWNER = { id: IDS.ownerRole, key: 'owner', name: 'Owner' };
const ANALYST = { id: IDS.analystRole, key: 'analyst', name: 'Analyst' };
/** The Analyst preset's permissions, as the API grants them: every `read` permission. */
const ANALYST_PERMISSIONS = ROLE_DEFINITIONS.analyst.permissions;

/** The Owner role's permissions that the admin's screens ask for. */
const OWNER_PERMISSIONS = [
  'store:read',
  'store:manage',
  'domains:manage',
  'store:transfer',
  'store:close',
  'settings:read',
  'settings:write',
  'orders:read',
  'orders:write',
  'orders:fulfill',
  'orders:refund',
  'customers:read',
  'customers:write',
  'customers:export',
  'customers:erase',
  'analytics:read',
  'discounts:read',
  'discounts:write',
  'payments:manage',
  'staff:manage',
  'products:read',
  'products:write',
  'products:delete',
  'collections:read',
  'collections:write',
  'collections:delete',
  'inventory:read',
  'inventory:write',
  'media:read',
  'media:write',
  'content:read',
  'content:write',
  'themes:read',
  'themes:write',
  'themes:publish',
  'billing:manage',
  'audit:read',
  'apps:manage',
] as const satisfies MeStore['permissions'];

export const ENTITLEMENTS: MeStore['entitlements'] = {
  'stores.max': 1,
  'staff.max': 3,
  'products.max': 100,
  'storage.max_bytes': 1_000_000,
  'themes.max_instances': 2,
  'domains.custom': true,
  'discounts.automatic': false,
  'checkout.abandoned_recovery': false,
  'analytics.reports': false,
  'api.access': false,
  'branding.remove_badge': false,
  transaction_fee_bps: 200,
  'support.level': 'standard',
};

export function storeOfMe(overrides: Partial<MeStore> = {}): MeStore {
  return {
    id: IDS.store,
    organizationId: IDS.organization,
    name: 'Northwind Lamps',
    handle: 'northwind',
    status: 'trial',
    suspendedBy: null,
    deletesAt: null,
    isDevelopment: false,
    needsMfa: false,
    role: OWNER,
    permissions: [...OWNER_PERMISSIONS],
    entitlements: ENTITLEMENTS,
    flags: {},
    ...overrides,
  };
}

export function me(overrides: Partial<Me> = {}): Me {
  return {
    user: {
      id: IDS.user,
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      locale: 'en',
      emailVerified: true,
      hasMfa: false,
    },
    organizations: [{ id: IDS.organization, name: 'Northwind', role: 'owner', mfaRequired: false }],
    stores: [storeOfMe()],
    flags: {},
    ...overrides,
  };
}

/** A staff member with the Analyst preset: everything to read, nothing to change. */
export function analystMe(): Me {
  return me({
    organizations: [],
    stores: [storeOfMe({ role: ANALYST, permissions: [...ANALYST_PERMISSIONS] })],
  });
}

/** A staff member with a custom role that opens Home and nothing else. */
export function homeOnlyMe(): Me {
  return me({
    organizations: [],
    stores: [
      storeOfMe({
        role: { id: IDS.viewerRole, key: 'viewer', name: 'Viewer' },
        permissions: ['store:read'],
      }),
    ],
  });
}

export const STORE: Answer<'getStore'> = {
  id: IDS.store,
  organizationId: IDS.organization,
  handle: 'northwind',
  name: 'Northwind Lamps',
  status: 'trial',
  countryCode: 'DE',
  currencyCode: 'EUR',
  timezone: 'Europe/Berlin',
  defaultLocale: 'de',
  primaryDomain: 'northwind.stores.localhost',
  createdAt: '2026-12-01T09:00:00.000Z',
  launchedAt: null,
  suspendedBy: null,
  deletesAt: null,
  isDevelopment: false,
};

export const MENU: Answer<'getMenu'> = {
  id: IDS.menu,
  handle: 'main-menu',
  title: 'Main menu',
  items: [
    { id: IDS.menuItem, title: 'Home', link: { type: 'home' }, items: [] },
    {
      id: IDS.otherMenuItem,
      title: 'Lamps',
      link: { type: 'collection', id: IDS.collection },
      items: [
        {
          id: IDS.childMenuItem,
          title: 'Brass desk lamp',
          link: { type: 'product', id: IDS.product },
          items: [],
        },
      ],
    },
  ],
  version: 3,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-02T09:00:00.000Z',
};

const VERSIONED = {
  version: 2,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-02T09:00:00.000Z',
};

export const PAGE: Answer<'getPage'> = {
  id: IDS.page,
  title: 'About us',
  handle: 'about-us',
  bodyHtml: '<p>We make lamps.</p>',
  templateSuffix: null,
  seo: { title: null, description: null },
  publishedAt: '2026-12-01T09:00:00.000Z',
  ...VERSIONED,
};

export const BLOG: Answer<'getBlog'> = {
  id: IDS.blog,
  title: 'News',
  handle: 'news',
  templateSuffix: null,
  seo: { title: null, description: null },
  articlesCount: 1,
  ...VERSIONED,
};

export const ARTICLE: Answer<'getArticle'> = {
  ...PAGE,
  id: IDS.article,
  blogId: IDS.blog,
  title: 'Opening day',
  handle: 'opening-day',
  excerpt: null,
  authorName: 'Ada',
  tags: ['Shop'],
  image: null,
};

export const CATALOG: Answer<'getThemeCatalog'>['data'] = [
  {
    id: IDS.theme,
    slug: 'base',
    name: 'Base',
    author: 'StoreBuilder',
    versions: [{ major: 1, version: '1.2.0' }],
    description: 'An all-rounder.',
    styles: [
      { slug: 'classic', name: 'Classic', colors: ['#ffffff', '#111827'] },
      { slug: 'midnight', name: 'Midnight', colors: ['#0f172a', '#f1f5f9'] },
    ],
  },
  {
    id: IDS.otherTheme,
    slug: 'bazaar',
    name: 'Bazaar',
    author: 'StoreBuilder',
    versions: [{ major: 1, version: '1.0.0' }],
    description: 'For many products.',
    styles: [{ slug: 'market', name: 'Market', colors: ['#ffffff', '#9a3412'] }],
  },
];

/** A store well within its plan. */
export const USAGE: Answer<'getUsage'> = {
  meters: [
    { entitlement: 'products.max', used: 120, limit: 10_000, level: 'ok' },
    { entitlement: 'storage.max_bytes', used: 1_200_000_000, limit: 10_737_418_240, level: 'ok' },
    { entitlement: 'staff.max', used: 3, limit: 3, level: 'reached' },
    { entitlement: 'themes.max_instances', used: 2, limit: 10, level: 'ok' },
    { entitlement: 'stores.max', used: 2, limit: null, level: 'ok' },
  ],
};

const planOf = (
  suffix: string,
  code: string,
  priceMonthly: number,
): Answer<'getBilling'>['plans'][number] => ({
  id: `plan_01h455vb4pex5vsknk084sn0${suffix}`,
  code: code.toLowerCase(),
  name: code,
  currency: 'IRR',
  priceMonthly,
  priceAnnual: priceMonthly * 10,
  entitlements: {
    'stores.max': 1,
    'staff.max': 5,
    'products.max': 1_000,
    'storage.max_bytes': 10_000_000_000,
    'themes.max_instances': 5,
    'domains.custom': true,
    'discounts.automatic': true,
    'checkout.abandoned_recovery': true,
    'analytics.reports': true,
    'api.access': false,
    'branding.remove_badge': false,
    transaction_fee_bps: 0,
    'support.level': 'standard',
  },
});

const PLANS = [
  planOf('1q', 'Starter', 490_000_000),
  planOf('2q', 'Growth', 1_290_000_000),
  planOf('3q', 'Pro', 3_900_000_000),
] as const;

/** A store in its trial that has not chosen a plan. */
export const BILLING: Answer<'getBilling'> = {
  subscription: {
    status: 'trialing',
    plan: PLANS[1],
    interval: null,
    trialEndsAt: '2027-01-15T09:00:00.000Z',
    currentPeriodStart: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    stopsAt: null,
    next: null,
  },
  plans: [...PLANS],
  openInvoice: null,
  credit: null,
  canPay: true,
};

export const BILLING_INVOICE: Answer<'listBillingInvoices'>['data'][number] = {
  id: 'binv_01h455vb4pex5vsknk084sn02q',
  number: 'SB-2027-000001',
  kind: 'start',
  status: 'open',
  planName: 'Pro',
  interval: 'month',
  periodStart: '2027-01-15T09:00:00.000Z',
  periodEnd: '2027-02-15T09:00:00.000Z',
  currency: 'IRR',
  subtotal: 3_900_000_000,
  taxPercent: null,
  tax: 0,
  total: 3_900_000_000,
  credit: 0,
  due: 3_900_000_000,
  issuedAt: '2027-01-01T09:00:00.000Z',
  dueAt: '2027-01-15T09:00:00.000Z',
  paidAt: null,
};

const BILLING_DETAILS: Answer<'getBillingDetails'> = {
  legalName: 'Northwind',
  email: 'ada@example.com',
  taxId: '',
  address: '',
  countryCode: 'IR',
  version: 1,
};

/** A store that has a product and a theme of its own, and lacks the rest. */
export const READINESS: Answer<'getLaunchReadiness'> = {
  isReady: false,
  checks: [
    { check: 'products', passed: true },
    { check: 'payments', passed: false },
    { check: 'shipping', passed: false },
    { check: 'policies', passed: false },
  ],
  suggestions: [
    { suggestion: 'theme', done: true },
    { suggestion: 'domain', done: false },
  ],
  isEmailVerified: true,
  launchedAt: null,
};

export const STOREFRONT_SETTINGS: Answer<'getStorefrontSettings'> = {
  homeTitle: '',
  homeDescription: '',
  isPasswordEnabled: false,
  hasPassword: false,
  version: 1,
};

export const FREE_DOMAIN: Answer<'getDomain'> = {
  id: IDS.otherDomain,
  hostname: 'northwind.stores.localhost',
  kind: 'platform',
  isPrimary: true,
  status: 'verified',
  certificate: 'active',
  problem: null,
  records: [],
  verifiedAt: '2026-12-01T09:00:00.000Z',
  lastCheckedAt: null,
  createdAt: '2026-12-01T09:00:00.000Z',
};

/** A domain whose records are not there yet. */
export const DOMAIN: Answer<'getDomain'> = {
  ...FREE_DOMAIN,
  id: IDS.domain,
  hostname: 'www.brand.com',
  kind: 'custom',
  isPrimary: false,
  status: 'pending',
  certificate: 'pending',
  problem: 'ownership_missing',
  records: [
    {
      purpose: 'ownership',
      type: 'TXT',
      name: '_storebuilder.www.brand.com',
      value: 'storebuilder-verification=secret',
    },
    { purpose: 'routing', type: 'CNAME', name: 'www.brand.com', value: 'shops.net' },
    { purpose: 'routing', type: 'A', name: 'www.brand.com', value: '203.0.113.7' },
  ],
  verifiedAt: null,
  lastCheckedAt: '2026-12-02T09:00:00.000Z',
};

const REDIRECT: Answer<'listRedirects'>['data'][number] = {
  id: IDS.redirect,
  from: '/products/old-lamp',
  to: '/products/lamp',
  kind: 'auto',
  createdAt: '2026-12-01T09:00:00.000Z',
};

const FOOTER_MENU = {
  id: IDS.footerMenu,
  handle: 'footer',
  title: 'Footer menu',
  itemCount: 1,
  version: 1,
  updatedAt: '2026-12-01T09:00:00.000Z',
};

export const THEME_INSTANCE: Answer<'getTheme'> = {
  id: IDS.themeInstance,
  theme: { id: IDS.theme, slug: 'base', name: 'Base' },
  major: 1,
  themeVersion: '1.2.0',
  update: null,
  name: 'Base',
  role: 'published',
  hasUnpublishedChanges: false,
  version: 2,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
};

export const DRAFT_THEME_INSTANCE: Answer<'getTheme'> = {
  ...THEME_INSTANCE,
  id: IDS.draftThemeInstance,
  name: 'Base (winter)',
  role: 'draft',
};

/** Newest first: a restore's autosave, what shoppers see, and the state before it. */
export const THEME_REVISIONS: Answer<'listThemeRevisions'>['data'] = [
  {
    id: 'trev_01h455vb4pex5vsknk084sn01c',
    kind: 'autosave',
    label: null,
    createdBy: { name: 'Sam Reed' },
    createdAt: '2026-12-03T09:00:00.000Z',
  },
  {
    id: 'trev_01h455vb4pex5vsknk084sn01b',
    kind: 'publish',
    label: null,
    createdBy: { name: 'Ada Lovelace' },
    createdAt: '2026-12-02T09:00:00.000Z',
  },
  {
    id: 'trev_01h455vb4pex5vsknk084sn01a',
    kind: 'publish',
    label: null,
    createdBy: null,
    createdAt: '2026-12-01T09:00:00.000Z',
  },
];

const PREVIEW_LINK: Answer<'listPreviewLinks'>['data'][number] = {
  id: 'pvl_01h455vb4pex5vsknk084sn01a',
  createdAt: '2026-12-03T09:00:00.000Z',
  expiresAt: '2026-12-10T09:00:00.000Z',
};

export const NO_CHANGES: Answer<'getThemeChanges'> = {
  replaces: null,
  settings: [],
  templates: [],
  problems: [],
};

export const THEME_SETTINGS: Answer<'getThemeSettings'> = {
  settings: { radius: 12 },
  version: 4,
};

/** A section type that goes in every template, unless told otherwise. */
function sectionType(name: string, rules: Readonly<Record<string, unknown>> = {}) {
  return {
    name,
    settings: {},
    blocks: [],
    maxBlocks: null,
    maxPerTemplate: null,
    templates: null,
    presets: [],
    loader: false,
    ...rules,
  };
}

/** A manifest with a setting of most kinds, in the shape `buildManifest` writes. */
const THEME_MANIFEST: Answer<'getThemeManifest'> = {
  locale: 'en',
  manifest: {
    manifestVersion: 1,
    name: 'Base',
    version: '1.2.0',
    major: 1,
    settings: {
      colorAccent: {
        kind: 'color',
        label: 'settings.colorAccent',
        group: 'colors',
        default: '#1d4ed8',
      },
      colorAccentText: {
        kind: 'color',
        label: 'settings.colorAccentText',
        group: 'colors',
        default: '#ffffff',
        contrastWith: ['colorAccent'],
      },
      radius: {
        kind: 'range',
        label: 'settings.radius',
        group: 'layout',
        min: 0,
        max: 24,
        step: 2,
        unit: 'px',
        default: 6,
      },
      headingWeight: {
        kind: 'select',
        label: 'settings.headingWeight',
        group: 'typography',
        options: [
          { value: '400', label: 'settings.headingWeights.regular' },
          { value: '700', label: 'settings.headingWeights.bold' },
        ],
        default: '700',
      },
      showAnnouncement: { kind: 'checkbox', label: 'Show announcement', default: false },
      announcement: {
        kind: 'text',
        label: 'Announcement',
        maxLength: 80,
        visibleIf: { setting: 'showAnnouncement', equals: true },
      },
      alignment: { kind: 'alignment', label: 'Alignment', default: 'start' },
      menu: { kind: 'menu', label: 'Menu' },
      featured: { kind: 'product_list', label: 'Featured products', max: 4 },
    },
    stylePresets: [
      { name: 'stylePresets.classic', settings: {} },
      { name: 'stylePresets.midnight', settings: { colorAccent: '#fbbf24', radius: 12 } },
    ],
    colorSchemes: ['default', 'inverse'],
    sections: {
      header: sectionType('sections.header.name', {
        templates: ['group.header'],
        maxPerTemplate: 1,
      }),
      footer: sectionType('Footer', { templates: ['group.footer'], maxPerTemplate: 1 }),
      hero: sectionType('sections.hero.name', {
        settings: {
          heading: { kind: 'text', label: 'Heading', maxLength: 120 },
          body: { kind: 'richtext', label: 'Body text', maxLength: 500 },
          height: {
            kind: 'range',
            label: 'Height',
            group: 'layout',
            min: 50,
            max: 100,
            step: 5,
            default: 60,
          },
          columns: {
            kind: 'number',
            label: 'Columns',
            group: 'layout',
            min: 1,
            max: 4,
            default: 2,
          },
          colorScheme: { kind: 'color_scheme', label: 'Color scheme', default: 'default' },
        },
        blocks: ['slide'],
        maxBlocks: 3,
        presets: [
          {
            name: 'Slideshow',
            settings: { height: 70 },
            blocks: [{ type: 'slide', settings: {} }],
          },
          { name: 'Tall hero', settings: { height: 100 }, blocks: [] },
        ],
      }),
      'rich-text': sectionType('Rich text'),
    },
    blocks: {
      slide: {
        name: 'Slide',
        settings: { title: { kind: 'text', label: 'Slide title', maxLength: 40 } },
        limit: null,
      },
    },
    migrations: [],
  },
  messages: {
    settings: {
      colorAccent: 'Accent',
      colorAccentText: 'Text on accent',
      radius: 'Corner radius',
      headingWeight: 'Heading weight',
      headingWeights: { regular: 'Regular', bold: 'Bold' },
    },
    sections: { header: { name: 'Site header' }, hero: { name: 'Hero' } },
    groups: { colors: 'Colors', layout: 'Layout', typography: 'Typography' },
    stylePresets: { classic: 'Classic', midnight: 'Midnight' },
  },
};

/** The theme's templates: a header, a home page with a slideshow, a product page and a footer. */
const THEME_TEMPLATES: Readonly<Record<string, Record<string, unknown>>> = {
  'group.header': {
    schemaVersion: 1,
    sections: { main: { type: 'header' } },
    order: ['main'],
  },
  index: {
    schemaVersion: 1,
    sections: {
      main: {
        type: 'hero',
        blocks: { one: { type: 'slide' }, two: { type: 'slide', disabled: true } },
        blockOrder: ['one', 'two'],
      },
      intro: { type: 'rich-text', disabled: true },
    },
    order: ['main', 'intro'],
  },
  product: { schemaVersion: 1, sections: { text: { type: 'rich-text' } }, order: ['text'] },
  'group.footer': {
    schemaVersion: 1,
    sections: { main: { type: 'footer' } },
    order: ['main'],
  },
};

export const GENERAL: Answer<'getGeneralSettings'> = {
  name: 'Northwind Lamps',
  timezone: 'Europe/Berlin',
  contactEmail: '',
  legalName: '',
  address: { line1: '', line2: '', city: '', region: '', postalCode: '' },
  unitSystem: 'metric',
  weightUnit: 'kg',
  orderNumberPrefix: '#',
  orderNumberSuffix: '',
  version: 1,
};

const ROLES: Answer<'listRoles'> = {
  data: [
    { ...OWNER, kind: 'system', permissions: [...OWNER_PERMISSIONS] },
    { id: IDS.adminRole, key: 'admin', name: 'Admin', kind: 'system', permissions: [] },
    { ...ANALYST, kind: 'preset', permissions: [...ANALYST_PERMISSIONS] },
  ],
  page: { nextCursor: null, hasMore: false },
};

export const TAX_SETTINGS: Answer<'getTaxSettings'> = {
  pricesIncludeTax: false,
  taxShipping: false,
  version: 1,
};

const TIMES = { createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z' };

export const PAYMENT_METHODS = {
  zarinpal: {
    id: 'pm_01h455vb4pex5vsknk084sn02q',
    provider: 'zarinpal',
    mode: 'test',
    displayName: 'Pay online',
    enabled: true,
    instructions: '',
    credentialsHint: '05be',
    canHoldPayments: false,
    ...TIMES,
  },
  cash: {
    id: 'pm_01h455vb4pex5vsknk084sn02r',
    provider: 'cash_on_delivery',
    mode: 'live',
    displayName: 'Cash',
    enabled: false,
    instructions: 'Have the exact amount ready.',
    credentialsHint: null,
    canHoldPayments: false,
    ...TIMES,
  },
} satisfies Record<string, Answer<'getPaymentProvider'>>;

export const TAX_RATES: readonly Answer<'createTaxRate'>[] = [
  {
    id: 'tax_01h455vb4pex5vsknk084sn02q',
    countryCode: 'DE',
    regionCode: '',
    name: 'MwSt',
    rate: '0.19',
  },
  {
    id: 'tax_01h455vb4pex5vsknk084sn02r',
    countryCode: 'US',
    regionCode: 'CA',
    name: 'State tax',
    rate: '0.0725',
  },
];

const ZONE_ID = 'sz_01h455vb4pex5vsknk084sn02q';

export const SHIPPING_ZONE: Answer<'getShippingZone'> = {
  id: ZONE_ID,
  name: 'Europe',
  countries: [
    { countryCode: 'DE', regionCodes: [] },
    { countryCode: 'US', regionCodes: ['CA', 'OR'] },
  ],
  rates: [
    {
      id: 'sr_01h455vb4pex5vsknk084sn02q',
      zoneId: ZONE_ID,
      name: 'Free',
      kind: 'price_based',
      price: { amount: 0 },
      minValue: 5000,
      maxValue: null,
      deliveryEstimate: '',
      isActive: false,
    },
    {
      id: 'sr_01h455vb4pex5vsknk084sn02r',
      zoneId: ZONE_ID,
      name: 'Parcel',
      kind: 'weight_based',
      price: { amount: 490 },
      minValue: 0,
      maxValue: 2500,
      deliveryEstimate: '2–4 days',
      isActive: true,
    },
  ],
};

export const PICKUP: Answer<'createDeliveryOption'> = {
  id: 'dopt_01h455vb4pex5vsknk084sn02q',
  kind: 'pickup',
  name: 'Collect in store',
  price: { amount: 0 },
  instructions: 'Marktplatz 1, every day until 18:00',
  countryCode: '',
  regionCode: '',
  cities: [],
  postalPrefixes: [],
  minOrderAmount: 0,
  isActive: true,
};

export const CUSTOMER_ADDRESS: Answer<'createCustomerAddress'> = {
  id: 'addr_01h455vb4pex5vsknk084sn02q',
  firstName: 'Ada',
  lastName: 'Byron',
  company: '',
  address1: '12 St James’s Square',
  address2: '',
  city: 'London',
  regionCode: '',
  postalCode: 'SW1Y 4JH',
  countryCode: 'GB',
  phone: '',
  isDefault: true,
};

export const CUSTOMER: Answer<'getCustomer'> = {
  id: 'cus_01h455vb4pex5vsknk084sn02q',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Byron',
  phone: '',
  state: 'registered',
  marketing: { accepted: true, changedAt: '2026-11-02T09:00:00.000Z', source: 'account' },
  tags: ['wholesale'],
  ordersCount: 0,
  totalSpent: { amount: 0, currency: 'EUR' },
  lastOrderAt: null,
  createdAt: '2026-11-01T09:00:00.000Z',
  updatedAt: '2026-11-02T09:00:00.000Z',
  version: 3,
  note: 'Prefers brass.',
  addresses: [CUSTOMER_ADDRESS],
};

export const SEGMENT: Answer<'getSegment'> = {
  id: 'seg_01h455vb4pex5vsknk084sn02q',
  name: 'Big spenders',
  match: 'all',
  conditions: [
    { field: 'totalSpent', relation: 'at_least', value: 50_000 },
    { field: 'location', relation: 'is', value: 'US-CA' },
  ],
  customersCount: 12,
  countedAt: '2026-12-25T09:25:00.000Z',
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
  version: 2,
};

export const CUSTOMER_EVENTS: Answer<'listCustomerEvents'>['data'] = [
  {
    id: 'cev_01h455vb4pex5vsknk084sn02t',
    type: 'order_placed',
    message: null,
    data: { orderId: 'ord_01h455vb4pex5vsknk084sn02q', orderName: '#1001' },
    actor: { type: 'shopper', name: null },
    createdAt: '2026-12-20T09:30:00.000Z',
  },
  {
    id: 'cev_01h455vb4pex5vsknk084sn02s',
    type: 'comment',
    message: 'Wants an invoice',
    data: {},
    actor: { type: 'user', name: 'Grace' },
    createdAt: '2026-11-03T09:00:00.000Z',
  },
  {
    id: 'cev_01h455vb4pex5vsknk084sn02r',
    type: 'subscribed',
    message: null,
    data: { source: 'account' },
    actor: { type: 'shopper', name: null },
    createdAt: '2026-11-02T09:00:00.000Z',
  },
];

const EUR = (amount: number) => ({ amount, currency: 'EUR' });

/** An order of two lamps, paid in cash on delivery: it waits for its payment. */
export const ORDER: Answer<'getOrder'> = {
  id: 'ord_01h455vb4pex5vsknk084sn02q',
  name: '#1001',
  placedAt: '2026-12-20T09:30:00.000Z',
  status: 'open',
  financialStatus: 'pending',
  fulfillmentStatus: 'unfulfilled',
  test: false,
  customerId: CUSTOMER.id,
  customerName: 'Ada Byron',
  email: 'ada@example.com',
  itemCount: 2,
  total: EUR(5_250),
  tags: ['gift'],
  version: 1,
  phone: '',
  locale: 'en',
  note: 'Please ring twice.',
  attributes: [],
  lines: [
    {
      id: 'ol_01h455vb4pex5vsknk084sn02q',
      productId: IDS.product,
      variantId: 'var_01h455vb4pex5vsknk084sn02q',
      title: 'Desk lamp',
      variantTitle: 'Brass',
      sku: 'LAMP-1',
      image: null,
      quantity: 2,
      fulfilledQuantity: 0,
      refundedQuantity: 0,
      fulfillableQuantity: 2,
      properties: [{ name: 'Engraving', value: 'A. B.' }],
      requiresShipping: true,
      unitPrice: EUR(2_250),
      subtotal: EUR(4_500),
      discount: EUR(500),
      tax: EUR(760),
      total: EUR(4_760),
      taxes: [{ title: 'MwSt', rate: '19', amount: EUR(760) }],
      isCustom: false,
    },
  ],
  discounts: [{ code: 'TEN', title: 'Ten off', amount: EUR(500) }],
  shipping: {
    title: 'Standard',
    amount: EUR(490),
    discount: EUR(0),
    tax: EUR(0),
    method: 'shipping',
    instructions: '',
  },
  taxes: [{ title: 'MwSt', rate: '19', amount: EUR(760) }],
  totals: {
    subtotal: EUR(4_500),
    discountTotal: EUR(500),
    shippingTotal: EUR(490),
    taxTotal: EUR(760),
    total: EUR(5_250),
    refunded: EUR(0),
    taxesIncluded: false,
  },
  shippingAddress: {
    firstName: 'Ada',
    lastName: 'Byron',
    company: '',
    address1: '12 St James’s Square',
    address2: '',
    city: 'London',
    regionCode: '',
    postalCode: 'SW1Y 4JH',
    countryCode: 'GB',
  },
  billingAddress: null,
  payment: { provider: 'cash_on_delivery', name: 'Cash on delivery' },
  paymentAction: null,
  captureBefore: null,
  transactions: [],
  fulfillments: [],
  refunds: [],
  risk: null,
  disputes: [],
  cancelledAt: null,
  cancelReason: null,
  actions: ['cancel', 'archive', 'mark_paid', 'fulfill'],
  updatedAt: '2026-12-20T09:30:00.000Z',
};

/** A draft order with a product at the catalog's price and an item of the merchant's own. */
export const DRAFT_ORDER: DraftOrder = {
  id: 'dord_01h455vb4pex5vsknk084sn02q',
  name: '#D7',
  status: 'open',
  email: 'ada@example.com',
  customerName: 'Ada Byron',
  itemCount: 3,
  total: EUR(5_750),
  order: null,
  version: 2,
  createdAt: '2026-12-21T09:30:00.000Z',
  updatedAt: '2026-12-21T09:40:00.000Z',
  customerId: null,
  phone: '',
  shippingAddress: null,
  billingAddress: null,
  note: '',
  lines: [
    {
      id: 'cl_01h455vb4pex5vsknk084sn02q',
      variantId: 'var_01h455vb4pex5vsknk084sn02q',
      title: 'Desk lamp',
      variantTitle: 'Brass',
      sku: 'LAMP-1',
      image: null,
      quantity: 2,
      price: EUR(2_250),
      hasOwnPrice: false,
      taxable: true,
      requiresShipping: true,
      total: EUR(4_500),
      isAvailable: true,
    },
    {
      id: 'cl_01h455vb4pex5vsknk084sn03q',
      variantId: null,
      title: 'Gift wrapping',
      variantTitle: '',
      sku: null,
      image: null,
      quantity: 1,
      price: EUR(350),
      hasOwnPrice: true,
      taxable: true,
      requiresShipping: false,
      total: EUR(350),
      isAvailable: true,
    },
  ],
  shipping: { name: 'Courier', price: EUR(900) },
  totals: {
    subtotal: EUR(4_850),
    discountTotal: EUR(0),
    shippingTotal: EUR(900),
    taxTotal: EUR(0),
    total: EUR(5_750),
    taxesIncluded: false,
    calculationVersion: 1,
  },
  message: '',
  sentAt: null,
  openedAt: null,
  paymentUrl: `https://northwind.example.com/cart/cart_01h455vb4pex5vsknk084sn02q#${'a'.repeat(43)}`,
};

export const ORDER_PLACED: Answer<'createOrderComment'> = {
  id: 'oev_01h455vb4pex5vsknk084sn02q',
  type: 'placed',
  message: null,
  data: { disputeStatus: null },
  actor: { type: 'shopper', name: null },
  createdAt: '2026-12-20T09:30:00.000Z',
};

/** Two days with their two days before; what is asked for a day is answered for these. */
export const OVERVIEW: Answer<'getAnalyticsOverview'> = {
  from: '2026-12-24',
  to: '2026-12-25',
  previousFrom: '2026-12-22',
  previousTo: '2026-12-23',
  currency: 'USD',
  sales: {
    current: { amount: 150_000, currency: 'USD' },
    previous: { amount: 100_000, currency: 'USD' },
  },
  orders: { current: 12, previous: 16 },
  averageOrderValue: {
    current: { amount: 12_500, currency: 'USD' },
    previous: { amount: 6_250, currency: 'USD' },
  },
  sessions: { current: 400, previous: 0 },
  conversionBps: { current: 300, previous: null },
  days: [
    { date: '2026-12-24', sales: { amount: 60_000, currency: 'USD' }, orders: 5, sessions: 150 },
    { date: '2026-12-25', sales: { amount: 90_000, currency: 'USD' }, orders: 7, sessions: 250 },
  ],
  previousDays: [
    { date: '2026-12-22', sales: { amount: 40_000, currency: 'USD' }, orders: 6, sessions: 0 },
    { date: '2026-12-23', sales: { amount: 60_000, currency: 'USD' }, orders: 10, sessions: 0 },
  ],
  funnel: {
    sessions: 400,
    viewedProduct: 200,
    addedToCart: 50,
    startedCheckout: 20,
    purchased: 12,
  },
  topProducts: [
    {
      productId: 'prod_01h455vb4pex5vsknk084sn02q',
      title: 'Paper lantern',
      quantity: 9,
      sales: { amount: 90_000, currency: 'USD' },
    },
  ],
  topSources: [
    { source: 'instagram', sessions: 260 },
    { source: 'direct', sessions: 100 },
    { source: 'blog.example.org', sessions: 40 },
  ],
};

const ABANDONED_CHECKOUTS: Answer<'listAbandonedCheckouts'>['data'] = [
  {
    id: 'cart_01jcz7m3k8e4rt5v6w7x8y9zab',
    email: 'grace@example.com',
    customerName: '',
    status: 'open',
    lines: [
      { title: 'Paper lantern', variantTitle: 'Large', quantity: 2 },
      { title: 'Candle', variantTitle: '', quantity: 1 },
    ],
    value: { amount: 5_300, currency: 'USD' },
    recoveryEmail: 'no_consent',
    openedAt: null,
    abandonedAt: '2026-12-24T10:00:00.000Z',
    order: null,
  },
  {
    id: 'cart_01jcz7m3k8e4rt5v6w7x8y9zac',
    email: 'ada@example.com',
    customerName: 'Ada Lovelace',
    status: 'recovered',
    lines: [{ title: 'Candle', variantTitle: '', quantity: 3 }],
    value: { amount: 1_500, currency: 'USD' },
    recoveryEmail: 'sent',
    openedAt: '2026-12-24T12:00:00.000Z',
    abandonedAt: '2026-12-24T09:00:00.000Z',
    order: { id: ORDER.id, name: ORDER.name, total: ORDER.total },
  },
];

export const DISCOUNT: Answer<'getDiscount'> = {
  id: 'disc_01h455vb4pex5vsknk084sn02q',
  code: 'LAMPS15',
  uniqueCodes: false,
  automatic: false,
  buyXGetY: null,
  eligibility: { type: 'everyone' },
  priority: 0,
  combinesWith: [],
  title: 'Winter lamps',
  value: { kind: 'percentage', percentageBps: 1_250 },
  target: { type: 'products', items: [{ id: IDS.product, title: 'Desk lamp' }] },
  minSubtotal: { amount: 5_000 },
  minQuantity: null,
  usageLimit: 100,
  usageLimitPerCustomer: 1,
  startsAt: '2026-12-01T09:00:30.000Z',
  endsAt: null,
  enabled: true,
  state: 'active',
  currency: 'EUR',
  usedCount: 0,
  createdAt: '2026-12-01T09:00:30.000Z',
  updatedAt: '2026-12-01T09:00:30.000Z',
  version: 3,
};

export const MEMBERS: Answer<'listMembers'> = {
  data: [
    {
      userId: IDS.user,
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      role: OWNER,
      joinedAt: '2026-12-01T09:00:00.000Z',
    },
    {
      userId: IDS.otherUser,
      name: 'Grace Hopper',
      email: 'grace@example.com',
      role: ANALYST,
      joinedAt: '2026-12-02T09:00:00.000Z',
    },
  ],
  page: { nextCursor: null, hasMore: false },
};

export const INVITATION: Answer<'listInvitations'>['data'][number] = {
  id: IDS.invitation,
  email: 'alan@example.com',
  role: ANALYST,
  status: 'pending',
  invitedBy: { userId: IDS.user, name: 'Ada Lovelace' },
  sentAt: '2026-12-03T09:00:00.000Z',
  expiresAt: '2026-12-10T09:00:00.000Z',
  createdAt: '2026-12-03T09:00:00.000Z',
};

const CODES_BY_STATUS: Readonly<Record<number, Problem['code']>> = {
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  412: 'version_conflict',
  422: 'validation_error',
  429: 'rate_limited',
  500: 'internal_error',
};

const IMAGE = {
  thumbnailUrl: 'https://img.example/thumb.webp',
  sizes: [{ width: 640, url: 'https://img.example/640.webp' }],
};

export const MEDIA: Answer<'getMedia'> = {
  id: IDS.media,
  kind: 'image',
  status: 'ready',
  failureReason: null,
  filename: 'brass-lamp.jpg',
  mimeType: 'image/jpeg',
  byteSize: 245_000,
  width: 1200,
  height: 1200,
  alt: null,
  focalPoint: null,
  image: IMAGE,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  version: 1,
};

export const VARIANT: Answer<'getProduct'>['variants'][number] = {
  id: IDS.variant,
  title: 'Default',
  optionValues: [],
  position: 1,
  sku: 'LAMP-1',
  barcode: null,
  price: { amount: 4900 },
  compareAtPrice: null,
  cost: null,
  taxable: true,
  requiresShipping: true,
  weightGrams: 1200,
  inventoryTracked: true,
  inventoryPolicy: 'deny',
  lowStockThreshold: null,
  mediaId: null,
};

/** A product without options: one variant, tracked, with one image. */
export const PRODUCT: Answer<'getProduct'> = {
  id: IDS.product,
  title: 'Brass desk lamp',
  handle: 'brass-desk-lamp',
  descriptionHtml: '<p>Warm light.</p>',
  status: 'active',
  vendor: 'Northwind',
  productType: 'Lamp',
  tags: ['brass'],
  templateSuffix: null,
  seo: { title: null, description: null },
  publishedAt: '2026-12-01T10:00:00.000Z',
  publishAt: null,
  options: [],
  variants: [VARIANT],
  media: [{ id: IDS.media, position: 1, alt: null, width: 1200, height: 1200, image: IMAGE }],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
  version: 4,
};

/** A field the store added to its products (CAT-010). */
export const CARE_FIELD: Answer<'listMetafieldDefinitions'>['data'][number] = {
  id: 'mfd_01h455vb4pex5vsknk084sn02q',
  ownerType: 'product',
  key: 'care',
  type: 'text',
  name: 'Care',
  description: 'How to keep it well',
  rules: { min: null, max: null, choices: [] },
  isVisible: true,
  version: 3,
};

export const REVIEW: Answer<'listReviews'>['data'][number] = {
  id: 'rev_01h455vb4pex5vsknk084sn02q',
  status: 'pending',
  rating: 4,
  title: 'Bright',
  body: 'A lovely lamp.\nSee https://lamps.example',
  authorName: 'Ada',
  suspicions: ['link'],
  product: { id: IDS.product, title: 'Brass desk lamp' },
  order: { id: 'ord_01h455vb4pex5vsknk084sn02q', name: '#1001' },
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

/** A product as lists show it. */
function summaryOf(product: Answer<'getProduct'>): Answer<'listProducts'>['data'][number] {
  const amounts = product.variants.map(({ price }) => price.amount);
  const { variants, media, ...fields } = product;
  return {
    ...fields,
    variantCount: variants.length,
    priceRange: { min: { amount: Math.min(...amounts) }, max: { amount: Math.max(...amounts) } },
    featuredMedia: media[0] ?? null,
  };
}

export const OTHER_PRODUCT: Answer<'getProduct'> = {
  ...PRODUCT,
  id: IDS.otherProduct,
  title: 'Linen shade',
  handle: 'linen-shade',
  status: 'draft',
  variants: [{ ...VARIANT, id: IDS.otherVariant, sku: 'SHADE-1', price: { amount: 1500 } }],
  media: [],
  version: 2,
};

export const COLLECTION: Answer<'getCollection'> = {
  id: IDS.collection,
  title: 'Desk lamps',
  handle: 'desk-lamps',
  descriptionHtml: '',
  kind: 'manual',
  rules: [],
  rulesMatch: 'all',
  sortOrder: 'manual',
  image: null,
  templateSuffix: null,
  seo: { title: null, description: null },
  published: true,
  publishedAt: '2026-12-01T10:00:00.000Z',
  productsCount: 1,
  membershipPending: false,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  version: 3,
};

export const AUTOMATED_COLLECTION: Answer<'getCollection'> = {
  ...COLLECTION,
  id: IDS.automatedCollection,
  title: 'Brass',
  handle: 'brass',
  kind: 'automated',
  rules: [{ field: 'tag', relation: 'equals', value: 'brass' }],
  sortOrder: 'title_asc',
  productsCount: 12,
};

const LOCATION: Answer<'listLocations'>['data'][number] = {
  id: IDS.location,
  name: 'Main warehouse',
  isDefault: true,
  isActive: true,
  createdAt: '2026-12-01T09:00:00.000Z',
};

/** A product import that went through, with rows reported in its error report. */
export const IMPORT_JOB: Answer<'getBulkJob'> = {
  id: IDS.job,
  kind: 'product_import',
  status: 'succeeded',
  dryRun: false,
  source: 'storebuilder',
  filename: 'lamps.csv',
  filters: {},
  progress: { current: 40, total: 40 },
  summary: { created: 12, updated: 3, unchanged: 0, failed: 2 },
  issueCount: 2,
  failureReason: null,
  cancelRequested: false,
  result: null,
  errorReport: {
    url: 'https://storage.test/bulk/errors.csv?signature=1',
    filename: 'lamps-errors.csv',
    expiresAt: '2026-12-10T10:15:00.000Z',
  },
  createdAt: '2026-12-10T09:00:00.000Z',
  startedAt: '2026-12-10T09:00:01.000Z',
  finishedAt: '2026-12-10T09:00:30.000Z',
};

/** A product export that is running. */
export const EXPORT_JOB: Answer<'getBulkJob'> = {
  id: IDS.otherJob,
  kind: 'product_export',
  status: 'running',
  dryRun: false,
  source: null,
  filename: null,
  filters: { vendor: 'Lumen' },
  progress: { current: 100, total: null },
  summary: { created: 100, updated: 0, unchanged: 0, failed: 0 },
  issueCount: 0,
  failureReason: null,
  cancelRequested: false,
  result: null,
  errorReport: null,
  createdAt: '2026-12-10T09:05:00.000Z',
  startedAt: '2026-12-10T09:05:01.000Z',
  finishedAt: null,
};

export const LEVEL: Answer<'listInventoryLevels'>['data'][number] = {
  variantId: IDS.variant,
  locationId: IDS.location,
  onHand: 8,
  committed: 1,
  reserved: 0,
  available: 7,
  tracked: true,
  inventoryPolicy: 'deny',
  availableForSale: true,
  updatedAt: '2026-12-02T10:00:00.000Z',
  product: { id: IDS.product, title: 'Brass desk lamp' },
  variant: { title: 'Default', sku: 'LAMP-1' },
};

const page = <T>(data: readonly T[]) => ({
  data: [...data],
  page: { nextCursor: null, hasMore: false },
});

/** The error the typed client raises for a problem response. */
export function problem(
  status: number,
  details: Partial<Problem> & { readonly current?: unknown } = {},
): ApiError {
  const { current, ...rest } = details;
  return new ApiError(`HTTP ${String(status)}`, {
    kind: 'status',
    operationId: 'test',
    status,
    requestId: 'req_test',
    current,
    problem: {
      type: 'about:blank',
      title: 'Problem',
      status,
      code: CODES_BY_STATUS[status] ?? 'bad_request',
      detail: '',
      requestId: 'req_test',
      errors: [],
      meta: {},
      ...rest,
    },
  });
}

/** What signing in answers. */
export function signedIn(): Answer<'signIn'> {
  return {
    user: me().user,
    session: { id: 'ses_01h455vb4pex5vsknk084sn02q', expiresAt: '2026-12-31T00:00:00.000Z' },
  };
}

export const networkError = (): ApiError =>
  new ApiError('down', { kind: 'network', operationId: 'test', status: null });

type Operations = { -readonly [K in keyof AdminApi]: ReturnType<typeof vi.fn<AdminApi[K]>> };

/** The confirmation of the order, sent. */
export const NOTIFICATION_SETTINGS = {
  senderName: '',
  logoId: null,
  color: '',
  footer: '',
  version: 1,
};

export const EMAIL_MESSAGE: Answer<'listEmailMessages'>['data'][number] = {
  id: 'msg_01h455vb4pex5vsknk084sn02q',
  type: 'order_confirmation',
  test: false,
  to: 'ada@example.com',
  subject: 'Order #1001 confirmed',
  status: 'sent',
  error: null,
  orderId: ORDER.id,
  createdAt: '2026-12-22T10:00:00.000Z',
  sentAt: '2026-12-22T10:00:01.000Z',
};

/** The default answers: a signed-in owner of one store. Override per test. */
function defaults(): Partial<{ [K in keyof AdminApi]: AdminApi[K] }> {
  let themeSettings = THEME_SETTINGS;
  const templates = new Map(
    Object.entries(THEME_TEMPLATES).map(([key, document]): [string, Answer<'getThemeTemplate'>] => [
      key,
      { key, document, version: 1, updatedAt: '2026-12-01T09:00:00.000Z' },
    ]),
  );
  return {
    getVersion: () => Promise.resolve({ service: 'api', version: '1.2.3', commit: null }),
    getMe: () => Promise.resolve(me()),
    getStore: () => Promise.resolve(STORE),
    getGeneralSettings: () => Promise.resolve(GENERAL),
    getTrackingSettings: () =>
      Promise.resolve({
        consent: 'where_required',
        googleAnalyticsId: '',
        metaPixelId: '',
        tagManagerId: '',
        version: 1,
      }),
    listProductFeeds: () =>
      Promise.resolve({
        data: (['google', 'meta'] as const).map((channel) => ({
          channel,
          enabled: false,
          url: `https://northwind.example.com/feeds/${channel}.xml`,
          generatedAt: null,
          items: 0,
          skipped: 0,
          failedAt: null,
        })),
      }),
    getCustomerAccountsSettings: () => Promise.resolve({ enabled: true, version: 1 }),
    getNotificationSettings: () => Promise.resolve(NOTIFICATION_SETTINGS),
    getNotificationPreferences: () => Promise.resolve({ newOrder: true, lowStock: true }),
    getSenderAddress: () => Promise.resolve({ sender: null }),
    listNotificationTemplates: () =>
      Promise.resolve({
        data: [
          { type: 'order_confirmation', audience: 'shopper', customizedLocales: ['fa'] },
          { type: 'staff_new_order', audience: 'staff', customizedLocales: [] },
        ],
      }),
    listEmailMessages: () => Promise.resolve(page([EMAIL_MESSAGE])),
    getTaxSettings: () => Promise.resolve(TAX_SETTINGS),
    listAnnouncements: () => Promise.resolve({ data: [] }),
    joinWaitlist: () => Promise.resolve(undefined),
    recordFunnelStep: () => Promise.resolve(undefined),
    getMyPreferences: () => Promise.resolve({ locale: 'en', tips: true }),
    getPaymentMode: () => Promise.resolve({ mode: null }),
    listPaymentProviders: () =>
      Promise.resolve({ data: [PAYMENT_METHODS.zarinpal, PAYMENT_METHODS.cash] }),
    listTaxRates: () =>
      Promise.resolve({ data: [...TAX_RATES], page: { nextCursor: null, hasMore: false } }),
    listDeliveryOptions: () => Promise.resolve({ data: [PICKUP] }),
    getReviewSettings: () =>
      Promise.resolve({
        requestEmails: false,
        requestAfterDays: 14,
        moderation: 'all',
        version: 1,
      }),
    listReviews: () => Promise.resolve(page([REVIEW])),
    listMetafieldDefinitions: () => Promise.resolve({ data: [CARE_FIELD] }),
    getProductMetafields: () =>
      Promise.resolve({ data: [{ definition: CARE_FIELD, value: 'Dust it' }] }),
    getVariantMetafields: () => Promise.resolve({ data: [] }),
    getCollectionMetafields: () => Promise.resolve({ data: [] }),
    getCustomerMetafields: () => Promise.resolve({ data: [] }),
    getOrderMetafields: () => Promise.resolve({ data: [] }),
    getInvoiceSettings: () =>
      Promise.resolve({ numbering: 'order', prefix: '', taxId: '', footer: '', version: 1 }),
    listDraftOrders: () => Promise.resolve(page([DRAFT_ORDER])),
    getDraftOrder: () => Promise.resolve(DRAFT_ORDER),
    listShippingZones: () =>
      Promise.resolve({ data: [SHIPPING_ZONE], page: { nextCursor: null, hasMore: false } }),
    listCustomers: () =>
      Promise.resolve({ data: [CUSTOMER], page: { nextCursor: null, hasMore: false } }),
    getCustomer: () => Promise.resolve(CUSTOMER),
    listCustomerEvents: () => Promise.resolve(page(CUSTOMER_EVENTS)),
    listSegments: () => Promise.resolve(page([SEGMENT])),
    getSegment: () => Promise.resolve(SEGMENT),
    countSegmentMatches: () => Promise.resolve({ count: 12 }),
    listOrders: () => Promise.resolve(page([ORDER])),
    getAnalyticsOverview: () => Promise.resolve(OVERVIEW),
    listAbandonedCheckouts: () => Promise.resolve(page(ABANDONED_CHECKOUTS)),
    getOrder: () => Promise.resolve(ORDER),
    listOrderEvents: () => Promise.resolve(page([ORDER_PLACED])),
    listDiscounts: () => Promise.resolve(page([DISCOUNT])),
    getDiscount: () => Promise.resolve(DISCOUNT),
    listRoles: () => Promise.resolve(ROLES),
    listMembers: () => Promise.resolve(MEMBERS),
    listInvitations: () =>
      Promise.resolve({ data: [INVITATION], page: { nextCursor: null, hasMore: false } }),
    signOut: () => Promise.resolve(undefined),
    listProducts: () => Promise.resolve(page([summaryOf(PRODUCT), summaryOf(OTHER_PRODUCT)])),
    getProduct: () => Promise.resolve(PRODUCT),
    listSavedViews: () => Promise.resolve({ data: [] }),
    listSavedSections: () => Promise.resolve({ data: [] }),
    listCollections: () => Promise.resolve(page([COLLECTION, AUTOMATED_COLLECTION])),
    getCollection: () => Promise.resolve(COLLECTION),
    listCollectionProducts: () =>
      Promise.resolve(
        page([
          {
            id: IDS.product,
            title: PRODUCT.title,
            handle: PRODUCT.handle,
            status: 'active',
            position: 1,
          },
        ]),
      ),
    listLocations: () => Promise.resolve(page([LOCATION])),
    listInventoryLevels: () => Promise.resolve(page([LEVEL])),
    listInventoryMovements: () => Promise.resolve(page([])),
    listMedia: () => Promise.resolve(page([MEDIA])),
    listBulkJobs: () => Promise.resolve(page([EXPORT_JOB, IMPORT_JOB])),
    listMenus: () =>
      Promise.resolve(
        page([
          {
            id: MENU.id,
            handle: MENU.handle,
            title: MENU.title,
            itemCount: 3,
            version: MENU.version,
            updatedAt: MENU.updatedAt,
          },
          FOOTER_MENU,
        ]),
      ),
    getMenu: () => Promise.resolve(MENU),
    listPages: () => Promise.resolve(page([PAGE])),
    getPage: () => Promise.resolve(PAGE),
    listBlogs: () => Promise.resolve({ data: [BLOG] }),
    getBlog: () => Promise.resolve(BLOG),
    listArticles: () => Promise.resolve(page([ARTICLE])),
    getArticle: () => Promise.resolve(ARTICLE),
    listRedirects: () => Promise.resolve(page([REDIRECT])),
    listThemes: () => Promise.resolve(page([THEME_INSTANCE, DRAFT_THEME_INSTANCE])),
    getTheme: () => Promise.resolve(THEME_INSTANCE),
    getThemeSettings: () => Promise.resolve(themeSettings),
    getThemeManifest: () => Promise.resolve(THEME_MANIFEST),
    getThemeChanges: () => Promise.resolve(NO_CHANGES),
    listThemeSubmissions: () => Promise.resolve({ data: [] }),
    listAppSubmissions: () => Promise.resolve({ data: [] }),
    listMarketplaceApps: () =>
      Promise.resolve({ data: [], page: { nextCursor: null, hasMore: false } }),
    getThemeCatalog: () => Promise.resolve({ data: [...CATALOG] }),
    getUsage: () => Promise.resolve(USAGE),
    getBilling: () => Promise.resolve(BILLING),
    previewPlanChange: () =>
      Promise.resolve({
        effect: 'on_payment',
        startsAt: '2027-01-15T09:00:00.000Z',
        currency: 'IRR',
        subtotal: 3_900_000_000,
        tax: 0,
        credit: 0,
        due: 3_900_000_000,
        exceeded: [],
      }),
    changePlan: () => Promise.resolve(BILLING),
    cancelSubscription: () => Promise.resolve(BILLING),
    resumeSubscription: () => Promise.resolve(BILLING),
    getBillingDetails: () => Promise.resolve(BILLING_DETAILS),
    updateBillingDetails: ({ body }) =>
      Promise.resolve({
        legalName: body.legalName ?? BILLING_DETAILS.legalName,
        email: body.email ?? BILLING_DETAILS.email,
        taxId: body.taxId ?? BILLING_DETAILS.taxId,
        address: body.address ?? BILLING_DETAILS.address,
        countryCode: body.countryCode ?? BILLING_DETAILS.countryCode,
        version: 2,
      }),
    listBillingInvoices: () => Promise.resolve(page([BILLING_INVOICE])),
    getBillingInvoiceDocument: () =>
      Promise.resolve({
        filename: 'SB-2027-000001.pdf',
        contentType: 'application/pdf',
        content: 'JVBERi0=',
      }),
    payBillingInvoice: () => Promise.resolve({ redirectUrl: 'https://bank.test/pay' }),
    confirmBillingPayment: () => Promise.resolve({ outcome: 'paid', billing: BILLING }),
    getLaunchReadiness: () => Promise.resolve(READINESS),
    getSampleData: () => Promise.resolve({ products: 0, collections: 0 }),
    getStorefrontSettings: () => Promise.resolve(STOREFRONT_SETTINGS),
    listThemeRevisions: () => Promise.resolve(page([...THEME_REVISIONS])),
    listPreviewLinks: () => Promise.resolve({ data: [PREVIEW_LINK] }),
    announceThemePresence: () => Promise.resolve({ others: [] }),
    listThemeTemplates: () =>
      Promise.resolve({
        data: [...templates.values()].map(({ key, version, updatedAt }) => ({
          key,
          version,
          updatedAt,
        })),
      }),
    getThemeTemplate: ({ params: { key } }) => {
      const template = templates.get(key);
      return template === undefined
        ? Promise.reject(problem(404, { code: 'not_found' }))
        : Promise.resolve(template);
    },
    // Changes what it answers from then on, as the API does.
    patchThemeTemplate: ({ params: { key }, expectedVersion, body }) => {
      const template = templates.get(key);
      if (template === undefined) return Promise.reject(problem(404, { code: 'not_found' }));
      if (template.version !== expectedVersion) {
        return Promise.reject(problem(412, { code: 'version_conflict', current: template }));
      }
      const applied = applyPatch(template.document, body.patch);
      if (!applied.ok) return Promise.reject(problem(422, { code: 'validation_error' }));
      const document = applied.value.document as Record<string, unknown>;
      const changed = { ...template, document, version: template.version + 1 };
      templates.set(key, changed);
      return Promise.resolve(changed);
    },
    patchThemeSettings: ({ expectedVersion, body }) => {
      if (themeSettings.version !== expectedVersion) {
        return Promise.reject(problem(412, { code: 'version_conflict', current: themeSettings }));
      }
      const applied = applyPatch(themeSettings.settings, body.patch);
      if (!applied.ok) return Promise.reject(problem(422, { code: 'validation_error' }));
      const settings = applied.value.document as Record<string, unknown>;
      themeSettings = { settings, version: themeSettings.version + 1 };
      return Promise.resolve(themeSettings);
    },
    getExternalSignIn: () => Promise.resolve({ provider: null }),
    createThemePreviewSession: () =>
      Promise.resolve({ token: 'v1.test.token.mac', expiresAt: '2026-12-01T10:00:00.000Z' }),
  };
}

export type FakeApi = AdminApi & Operations;

/** A fake client whose operations are spies; `overrides` replace the default answers. */
export function fakeApi(overrides: Partial<{ [K in keyof AdminApi]: AdminApi[K] }> = {}): FakeApi {
  const answers: Partial<Record<string, (...args: never[]) => unknown>> = {
    ...defaults(),
    ...overrides,
  };
  const spies = new Map<string, unknown>();
  return new Proxy({} as FakeApi, {
    get(_target, name) {
      if (typeof name !== 'string') return undefined;
      let spy = spies.get(name);
      if (spy === undefined) {
        const answer = answers[name];
        spy = vi.fn(answer ?? (() => Promise.reject(new Error(`the test did not expect ${name}`))));
        spies.set(name, spy);
      }
      return spy;
    },
  });
}
