// Store settings in the Admin API (API design §10.2, `GET, PATCH /settings/{group}`). P1 delivers
// the `general` group (TEN-005): the store's name and time zone, how customers and authorities
// reach the business, the unit system and the order-number format. Each group is a versioned
// resource: a change sends the version it read as `If-Match` (API design §6.2).
import { z } from 'zod';

import { EmailAddress } from './auth.ts';
import { DISCOUNT_CODE_MAX_LENGTH } from './discount-code.ts';
import { MediaId } from './media.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Settings'];

export const UNIT_SYSTEMS = ['metric', 'imperial'] as const;

export const WEIGHT_UNITS = ['kg', 'g', 'lb', 'oz'] as const;

/** The weight units of each unit system: a store weighs in its own system. */
export const WEIGHT_UNITS_BY_SYSTEM: Readonly<
  Record<(typeof UNIT_SYSTEMS)[number], readonly (typeof WEIGHT_UNITS)[number][]>
> = Object.freeze({ metric: ['kg', 'g'], imperial: ['lb', 'oz'] });

export const ORDER_NUMBER_AFFIX_MAX_LENGTH = 10;

/** Optional text: an empty string means none, so that a form field maps onto it unchanged. */
function optionalText(max: number) {
  return z.string().trim().max(max);
}

const OrderNumberAffix = z
  .string()
  .max(ORDER_NUMBER_AFFIX_MAX_LENGTH)
  .regex(/^[^\s\p{Cc}]*$/u, { error: 'Use no spaces.' })
  .meta({ description: 'Printed around the order number, without spaces; may be empty.' });

export const BusinessAddress = z
  .object({
    line1: optionalText(200),
    line2: optionalText(200),
    city: optionalText(100),
    region: optionalText(100),
    postalCode: optionalText(20),
  })
  .meta({
    id: 'BusinessAddress',
    description: 'In the store’s country. Empty strings for the parts not given.',
  });

const generalFields = {
  name: z.string().trim().min(1).max(100).meta({ description: 'The store’s name.' }),
  timezone: z
    .string()
    .min(1)
    .max(64)
    .meta({ description: 'IANA time zone of reports and dates.', examples: ['Europe/Berlin'] }),
  contactEmail: z.union([z.literal(''), EmailAddress]).meta({
    description: 'Where customers write to; also the sender’s reply address. Empty when not set.',
  }),
  legalName: optionalText(200).meta({
    description: 'The registered name of the business, for invoices and policies; may be empty.',
  }),
  address: BusinessAddress,
  unitSystem: z.enum(UNIT_SYSTEMS),
  weightUnit: z.enum(WEIGHT_UNITS).meta({
    description:
      'The default weight unit of products, of the unit system (`kg` or `g` for metric, `lb` ' +
      'or `oz` for imperial); otherwise the issue `weight_unit_mismatch`.',
  }),
  orderNumberPrefix: OrderNumberAffix,
  orderNumberSuffix: OrderNumberAffix,
};

export const GeneralSettings = z
  .object({ ...generalFields, version: z.int().positive() })
  .meta({ id: 'GeneralSettings', description: 'The general settings of a store (TEN-005).' });

export const UpdateGeneralSettingsRequest = z
  .object({
    name: generalFields.name.optional(),
    timezone: generalFields.timezone.optional(),
    contactEmail: generalFields.contactEmail.optional(),
    legalName: generalFields.legalName.optional(),
    address: BusinessAddress.optional(),
    unitSystem: generalFields.unitSystem.optional(),
    weightUnit: generalFields.weightUnit.optional(),
    orderNumberPrefix: generalFields.orderNumberPrefix.optional(),
    orderNumberSuffix: generalFields.orderNumberSuffix.optional(),
  })
  .meta({
    id: 'UpdateGeneralSettingsRequest',
    description: 'Omitted fields stay as they are; an address replaces the whole address.',
  });

const storeParams = z.object({ storeId: StoreId });

const PATH = '/admin/v1/stores/{storeId}/settings/general';

export const getGeneralSettings = defineRoute({
  operationId: 'getGeneralSettings',
  surface: 'admin',
  method: 'GET',
  path: PATH,
  summary: 'Get the general settings',
  tags,
  permission: 'settings:read',
  versioned: true,
  params: storeParams,
  responses: { 200: GeneralSettings, 401: Problem, 403: Problem, 404: Problem },
});

export const updateGeneralSettings = defineRoute({
  operationId: 'updateGeneralSettings',
  surface: 'admin',
  method: 'PATCH',
  path: PATH,
  summary: 'Update the general settings',
  description:
    'Needs `If-Match` with the version read; 412 with the current settings when they changed ' +
    'since.',
  tags,
  permission: 'settings:write',
  audit: 'settings.updated',
  versioned: true,
  params: storeParams,
  body: UpdateGeneralSettingsRequest,
  responses: {
    200: GeneralSettings,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(GeneralSettings),
    422: Problem,
  },
});

const accountsEnabled = z.boolean().meta({
  description:
    'Whether shoppers can sign in to an account with a code sent by email. While off, no one ' +
    'signs in and signed-in shoppers do not reach their account; customers are kept.',
});

export const CustomerAccountsSettings = z
  .object({ enabled: accountsEnabled, version: z.int().positive() })
  .meta({ id: 'CustomerAccountsSettings', description: 'Customer accounts (IDN-013).' });

const CUSTOMER_ACCOUNTS_PATH = '/admin/v1/stores/{storeId}/settings/customer-accounts';

export const getCustomerAccountsSettings = defineRoute({
  operationId: 'getCustomerAccountsSettings',
  surface: 'admin',
  method: 'GET',
  path: CUSTOMER_ACCOUNTS_PATH,
  summary: 'Get the settings of customer accounts',
  tags,
  permission: 'settings:read',
  versioned: true,
  params: storeParams,
  responses: { 200: CustomerAccountsSettings, 401: Problem, 403: Problem, 404: Problem },
});

export const updateCustomerAccountsSettings = defineRoute({
  operationId: 'updateCustomerAccountsSettings',
  surface: 'admin',
  method: 'PATCH',
  path: CUSTOMER_ACCOUNTS_PATH,
  summary: 'Update the settings of customer accounts',
  description:
    'Needs `If-Match` with the version read; 412 with the current settings when they changed ' +
    'since. The settings groups of a store share one version.',
  tags,
  permission: 'settings:write',
  audit: 'settings.customer_accounts_updated',
  versioned: true,
  params: storeParams,
  body: z
    .object({ enabled: accountsEnabled })
    .partial()
    .meta({ id: 'UpdateCustomerAccountsSettingsRequest' }),
  responses: {
    200: CustomerAccountsSettings,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(CustomerAccountsSettings),
    422: Problem,
  },
});

export const CHECKOUT_FIELD_RULES = ['hidden', 'optional', 'required'] as const;

const checkoutSettings = {
  phone: z.enum(CHECKOUT_FIELD_RULES).meta({ description: 'The phone number.' }),
  company: z.enum(CHECKOUT_FIELD_RULES).meta({ description: 'The company of an address.' }),
  orderNotes: z.boolean().meta({ description: 'Whether the shopper may write a note.' }),
  marketingOptIn: z.boolean().meta({
    description: 'Whether the shopper is offered marketing email. It is never chosen for them.',
  }),
  termsRequired: z.boolean().meta({
    description: 'Whether the shopper has to accept the terms before paying.',
  }),
};

/** Three days: later than that an email no longer reminds anybody. */
export const CHECKOUT_RECOVERY_HOURS_MAX = 72;

export const CheckoutRecovery = z
  .object({
    enabled: z.boolean().meta({
      description:
        'Whether shoppers who left are sent an email with a link that restores their cart. Only ' +
        'those who agreed to marketing email are.',
    }),
    afterHours: z.int().min(1).max(CHECKOUT_RECOVERY_HOURS_MAX).meta({
      description: 'Hours without a visit after which a checkout counts as abandoned.',
    }),
    discountCode: z.string().trim().max(DISCOUNT_CODE_MAX_LENGTH).meta({
      description:
        'A discount code the email offers and its link applies, while it can be used. Empty for none.',
    }),
  })
  .meta({ id: 'CheckoutRecovery', description: 'Abandoned checkouts (CHK-010).' });

const captureMode = z.enum(['automatic', 'manual']).meta({
  description:
    'When the money of a payment is taken: at once, or by staff later (PAY-009). Only of ' +
    'payment methods that can hold a payment (`canHoldPayments`); the others take it at once.',
});

export const CheckoutSettings = z
  .object({
    ...checkoutSettings,
    captureMode,
    recovery: CheckoutRecovery,
    version: z.int().positive(),
  })
  .meta({ id: 'CheckoutSettings', description: 'What the checkout asks for (CHK-011).' });

const CHECKOUT_PATH = '/admin/v1/stores/{storeId}/settings/checkout';

export const getCheckoutSettings = defineRoute({
  operationId: 'getCheckoutSettings',
  surface: 'admin',
  method: 'GET',
  path: CHECKOUT_PATH,
  summary: 'Get the checkout settings',
  tags,
  permission: 'settings:read',
  versioned: true,
  params: storeParams,
  responses: { 200: CheckoutSettings, 401: Problem, 403: Problem, 404: Problem },
});

export const updateCheckoutSettings = defineRoute({
  operationId: 'updateCheckoutSettings',
  surface: 'admin',
  method: 'PATCH',
  path: CHECKOUT_PATH,
  summary: 'Update the checkout settings',
  description:
    'Needs `If-Match` with the version read; 412 with the current settings when they changed ' +
    'since. The settings groups of a store share one version.',
  tags,
  permission: 'settings:write',
  audit: 'settings.checkout_updated',
  versioned: true,
  params: storeParams,
  body: z
    .object({ ...checkoutSettings, captureMode, recovery: CheckoutRecovery })
    .partial()
    .meta({ id: 'UpdateCheckoutSettingsRequest' }),
  responses: {
    200: CheckoutSettings,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(CheckoutSettings),
    422: Problem,
  },
});

/** What a storefront's checkout has to know of them. */
export const StorefrontCheckoutSettings = z
  .object(checkoutSettings)
  .meta({ id: 'StorefrontCheckoutSettings' });

export const SENDER_NAME_MAX_LENGTH = 100;

const senderName = z
  .string()
  .trim()
  .max(SENDER_NAME_MAX_LENGTH)
  .regex(/^[^\p{Cc}]*$/u)
  .meta({ description: 'Who emails to shoppers come from; the store’s name when empty.' });

export const EMAIL_FOOTER_MAX_LENGTH = 500;

/** How emails look, beyond what the theme says (P6.6.2). */
const emailBranding = {
  logoId: MediaId.nullable().meta({
    description: 'The picture above every email; the logo of the theme when `null`.',
  }),
  color: z
    .union([z.literal(''), z.string().regex(/^#[0-9a-f]{6}$/i)])
    .meta({ description: 'Of the buttons, as `#rrggbb`; the theme’s accent when empty.' }),
  footer: z
    .string()
    .trim()
    .max(EMAIL_FOOTER_MAX_LENGTH)
    // Lines are allowed, other control characters are not.
    .regex(/^[^\p{Cc}]*(?:\n[^\p{Cc}]*)*$/u)
    .meta({ description: 'Plain text under every email, such as the address of the business.' }),
};

export const NotificationSettings = z
  .object({ senderName, ...emailBranding, version: z.int().positive() })
  .meta({ id: 'NotificationSettings', description: 'How a store’s emails are sent (NTF-001).' });

/** The longest home page title and description search engines show whole, with some room. */
export const SEO_TITLE_MAX_LENGTH = 200;
export const SEO_DESCRIPTION_MAX_LENGTH = 500;
export const STOREFRONT_PASSWORD_MIN_LENGTH = 4;
export const STOREFRONT_PASSWORD_MAX_LENGTH = 100;

const plainText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\p{Cc}]*$/u);

const storefrontSettings = {
  homeTitle: plainText(SEO_TITLE_MAX_LENGTH).meta({
    description:
      'The title of the home page for search engines and shared links; the store’s name when empty.',
  }),
  homeDescription: plainText(SEO_DESCRIPTION_MAX_LENGTH).meta({
    description: 'What search engines may show under it.',
  }),
  isPasswordEnabled: z.boolean().meta({
    description:
      'Whether visitors need the password to see the store (TEN-007). Launching the store turns it off.',
  }),
};

export const StorefrontSettings = z
  .object({
    ...storefrontSettings,
    hasPassword: z.boolean().meta({
      description: 'Whether a password was set. It is kept as a hash and never shown.',
    }),
    version: z.int().positive(),
  })
  .meta({
    id: 'StorefrontSettings',
    description: 'Online store → Preferences (TEN-007, SFR-008).',
  });

const STOREFRONT_PATH = '/admin/v1/stores/{storeId}/settings/storefront';

export const getStorefrontSettings = defineRoute({
  operationId: 'getStorefrontSettings',
  surface: 'admin',
  method: 'GET',
  path: STOREFRONT_PATH,
  summary: 'Get the preferences of the online store',
  tags,
  permission: 'settings:read',
  versioned: true,
  params: storeParams,
  responses: { 200: StorefrontSettings, 401: Problem, 403: Problem, 404: Problem },
});

export const updateStorefrontSettings = defineRoute({
  operationId: 'updateStorefrontSettings',
  surface: 'admin',
  method: 'PATCH',
  path: STOREFRONT_PATH,
  summary: 'Update the preferences of the online store',
  description:
    'Needs `If-Match` with the version read; 412 with the current settings when they changed ' +
    'since. The settings groups of a store share one version. Turning the password on needs one, ' +
    'now or from before. Another password locks out everybody who had the old one.',
  tags,
  permission: 'settings:write',
  audit: 'settings.storefront_updated',
  versioned: true,
  params: storeParams,
  body: z
    .object({
      ...storefrontSettings,
      password: z
        .string()
        .min(STOREFRONT_PASSWORD_MIN_LENGTH)
        .max(STOREFRONT_PASSWORD_MAX_LENGTH)
        .meta({
          description:
            'What visitors are asked for. Shared with many, so not one you use elsewhere.',
        }),
    })
    .partial()
    .meta({ id: 'UpdateStorefrontSettingsRequest' }),
  responses: {
    200: StorefrontSettings,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(StorefrontSettings),
    422: Problem,
  },
});

const NOTIFICATIONS_PATH = '/admin/v1/stores/{storeId}/settings/notifications';

export const getNotificationSettings = defineRoute({
  operationId: 'getNotificationSettings',
  surface: 'admin',
  method: 'GET',
  path: NOTIFICATIONS_PATH,
  summary: 'Get the settings of notifications',
  tags,
  permission: 'settings:read',
  versioned: true,
  params: storeParams,
  responses: { 200: NotificationSettings, 401: Problem, 403: Problem, 404: Problem },
});

export const updateNotificationSettings = defineRoute({
  operationId: 'updateNotificationSettings',
  surface: 'admin',
  method: 'PATCH',
  path: NOTIFICATIONS_PATH,
  summary: 'Update the settings of notifications',
  description:
    'Needs `If-Match` with the version read; 412 with the current settings when they changed ' +
    'since. The settings groups of a store share one version.',
  tags,
  permission: 'settings:write',
  audit: 'settings.notifications_updated',
  versioned: true,
  params: storeParams,
  body: z
    .object({ senderName, ...emailBranding })
    .partial()
    .meta({ id: 'UpdateNotificationSettingsRequest' }),
  responses: {
    200: NotificationSettings,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(NotificationSettings),
    422: Problem,
  },
});

const taxSettings = {
  pricesIncludeTax: z.boolean().meta({
    description:
      'Whether the prices of products and shipping contain their tax (TAX-001). A change does not ' +
      'change any price, only what the price means.',
  }),
  taxShipping: z.boolean().meta({ description: 'Whether shipping is taxed (TAX-002).' }),
};

export const TaxSettings = z
  .object({ ...taxSettings, version: z.int().positive() })
  .meta({ id: 'TaxSettings', description: 'How a store charges tax; its rates: `/taxes/rates`.' });

const TAXES_PATH = '/admin/v1/stores/{storeId}/settings/taxes';

export const getTaxSettings = defineRoute({
  operationId: 'getTaxSettings',
  surface: 'admin',
  method: 'GET',
  path: TAXES_PATH,
  summary: 'Get the tax settings',
  tags,
  permission: 'settings:read',
  versioned: true,
  params: storeParams,
  responses: { 200: TaxSettings, 401: Problem, 403: Problem, 404: Problem },
});

export const updateTaxSettings = defineRoute({
  operationId: 'updateTaxSettings',
  surface: 'admin',
  method: 'PATCH',
  path: TAXES_PATH,
  summary: 'Update the tax settings',
  description:
    'Needs `If-Match` with the version read; 412 with the current settings when they changed ' +
    'since. The settings groups of a store share one version.',
  tags,
  permission: 'settings:write',
  audit: 'settings.taxes_updated',
  versioned: true,
  params: storeParams,
  body: z.object(taxSettings).partial().meta({ id: 'UpdateTaxSettingsRequest' }),
  responses: {
    200: TaxSettings,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(TaxSettings),
    422: Problem,
  },
});

export const SETTINGS_ROUTES = Object.freeze([
  getGeneralSettings,
  updateGeneralSettings,
  getCustomerAccountsSettings,
  updateCustomerAccountsSettings,
  getCheckoutSettings,
  updateCheckoutSettings,
  getStorefrontSettings,
  updateStorefrontSettings,
  getNotificationSettings,
  updateNotificationSettings,
  getTaxSettings,
  updateTaxSettings,
] as const);
