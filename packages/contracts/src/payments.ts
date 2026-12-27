// Payments (P4-WP6; API design §10.2, §10.4; PAY-001–PAY-007; commerce flows §5): the payment
// methods of a store in the Admin API, and the endpoint payment providers notify. Credentials go in
// and never come out: an answer holds the end of one, enough to recognize it.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Payments'];

export const PaymentProviderId = typeIdSchema('paymentProvider');

/** Methods the shopper pays with online, through the merchant's own account at a provider. */
export const PAYMENT_GATEWAYS = ['zarinpal', 'zibal'] as const;
/** Methods paid outside the platform, with the merchant's instructions (PAY-003). */
export const MANUAL_PAYMENT_METHODS = ['cash_on_delivery', 'bank_transfer'] as const;
export const PAYMENT_PROVIDERS = [...PAYMENT_GATEWAYS, ...MANUAL_PAYMENT_METHODS] as const;

export const PAYMENT_MODES = ['test', 'live'] as const;

/** The currencies a gateway takes: a store of another currency cannot offer it. */
export const PAYMENT_GATEWAY_CURRENCIES: Readonly<
  Record<(typeof PAYMENT_GATEWAYS)[number], readonly string[]>
> = Object.freeze({ zarinpal: ['IRR'], zibal: ['IRR'] });

export const PAYMENT_NAME_MAX_LENGTH = 60;
export const PAYMENT_INSTRUCTIONS_MAX_LENGTH = 1_000;

const mode = z.enum(PAYMENT_MODES).meta({
  description:
    '`test` pays through the provider’s sandbox, with no money. A provider’s test and live ' +
    'accounts are two payment methods, of which one at a time is enabled.',
});
const displayName = z
  .string()
  .trim()
  .min(1)
  .max(PAYMENT_NAME_MAX_LENGTH)
  .meta({ description: 'What shoppers read.' });
const instructions = z
  .string()
  .trim()
  .max(PAYMENT_INSTRUCTIONS_MAX_LENGTH)
  .meta({ description: 'Plain text for the shopper: how to pay, such as the account to use.' });

export const ZarinpalCredentials = z
  .strictObject({
    merchantId: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, {
        error: 'Use the merchant ID of the gateway, 36 characters.',
      }),
  })
  .meta({
    id: 'ZarinpalCredentials',
    description: 'Written, never read: stored encrypted. The sandbox accepts any UUID.',
  });

/** The merchant ID of Zibal's test account, which everybody shares. */
export const ZIBAL_TEST_MERCHANT = 'zibal';

export const ZibalCredentials = z
  .strictObject({
    merchantId: z
      .string()
      .trim()
      .regex(/^[0-9A-Za-z_-]{4,64}$/, { error: 'Use the merchant ID of the gateway.' }),
  })
  .meta({
    id: 'ZibalCredentials',
    description:
      'Written, never read: stored encrypted. The test account is `zibal`, for everybody, and is ' +
      'refused for a live one.',
  });

export const PaymentProvider = z
  .object({
    id: PaymentProviderId,
    provider: z.enum(PAYMENT_PROVIDERS),
    mode,
    displayName: z.string(),
    enabled: z.boolean(),
    instructions: z.string().meta({ description: 'Of a manual method; empty otherwise.' }),
    credentialsHint: z.string().nullable().meta({
      description: 'The last four characters of the credential; null for a manual method.',
    }),
    canHoldPayments: z.boolean().default(false).meta({
      description: 'Whether a payment can wait before its money is taken (PAY-009).',
    }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'PaymentProvider' });

const PROVIDERS = '/admin/v1/stores/{storeId}/payments/providers';
const storeParams = z.object({ storeId: StoreId });
const providerParams = z.object({ storeId: StoreId, paymentProviderId: PaymentProviderId });
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listPaymentProviders = defineRoute({
  operationId: 'listPaymentProviders',
  surface: 'admin',
  method: 'GET',
  path: PROVIDERS,
  summary: 'List the payment methods, in the order shoppers see them',
  description: 'All of them, without pages: a store has each at most once per mode.',
  tags,
  permission: 'payments:manage',
  params: storeParams,
  responses: { 200: z.object({ data: z.array(PaymentProvider) }), ...refusals },
});

export const createPaymentProvider = defineRoute({
  operationId: 'createPaymentProvider',
  surface: 'admin',
  method: 'POST',
  path: PROVIDERS,
  summary: 'Add a payment method',
  description:
    'Enabling a gateway’s account disables its other one. 409 when the store has the method in ' +
    'this mode; 422 when enabling a gateway that does not take the store’s currency.',
  tags,
  permission: 'payments:manage',
  audit: 'payment_provider.created',
  stepUp: true,
  params: storeParams,
  body: z
    .discriminatedUnion('provider', [
      z.strictObject({
        provider: z.literal('zarinpal'),
        mode,
        displayName,
        credentials: ZarinpalCredentials,
        enabled: z.boolean().default(false),
      }),
      z.strictObject({
        provider: z.literal('zibal'),
        mode,
        displayName,
        credentials: ZibalCredentials,
        enabled: z.boolean().default(false),
      }),
      z.strictObject({
        provider: z.enum(MANUAL_PAYMENT_METHODS),
        displayName,
        instructions: instructions.default(''),
        enabled: z.boolean().default(false),
      }),
    ])
    .meta({ id: 'CreatePaymentProviderBody' }),
  responses: { 201: PaymentProvider, ...refusals, 409: Problem, 422: Problem },
});

export const getPaymentProvider = defineRoute({
  operationId: 'getPaymentProvider',
  surface: 'admin',
  method: 'GET',
  path: `${PROVIDERS}/{paymentProviderId}`,
  summary: 'Get a payment method',
  tags,
  permission: 'payments:manage',
  params: providerParams,
  responses: { 200: PaymentProvider, ...refusals },
});

export const updatePaymentProvider = defineRoute({
  operationId: 'updatePaymentProvider',
  surface: 'admin',
  method: 'PATCH',
  path: `${PROVIDERS}/{paymentProviderId}`,
  summary: 'Update a payment method',
  description:
    'New credentials replace the old ones; without them, the old ones stay. 422 for credentials ' +
    'of a manual method, for instructions of a gateway, and for enabling a gateway that does not ' +
    'take the store’s currency.',
  tags,
  permission: 'payments:manage',
  audit: 'payment_provider.updated',
  stepUp: true,
  params: providerParams,
  body: z
    .strictObject({
      displayName: displayName.optional(),
      instructions: instructions.optional(),
      credentials: z.union([ZarinpalCredentials, ZibalCredentials]).optional().meta({
        description: 'Of the method’s own provider.',
      }),
      enabled: z.boolean().optional(),
    })
    .meta({ id: 'UpdatePaymentProviderBody' }),
  responses: { 200: PaymentProvider, ...refusals, 422: Problem },
});

export const deletePaymentProvider = defineRoute({
  operationId: 'deletePaymentProvider',
  surface: 'admin',
  method: 'DELETE',
  path: `${PROVIDERS}/{paymentProviderId}`,
  summary: 'Delete a payment method and its credentials',
  description:
    '409 once shoppers have paid with it: its payments still need the account. Disable it instead.',
  tags,
  permission: 'payments:manage',
  audit: 'payment_provider.deleted',
  stepUp: true,
  params: providerParams,
  responses: { 204: null, ...refusals, 409: Problem },
});

export const receivePaymentNotification = defineRoute({
  operationId: 'receivePaymentNotification',
  surface: 'webhooks',
  method: 'POST',
  path: '/webhooks/payments/{provider}/{storeId}/{paymentProviderId}',
  summary: 'A payment provider’s notification',
  description:
    'Stored as sent, then its signature is checked with the secret of the payment method; what it ' +
    'says is acted on afterwards. 202 also for a repeated one. 401 when the signature is wrong; ' +
    '404 for a payment method that does not exist, or whose provider sends no notifications.',
  tags,
  params: z.object({
    provider: z.string().regex(/^[a-z][a-z_]{0,31}$/),
    storeId: StoreId,
    paymentProviderId: PaymentProviderId,
  }),
  body: z.unknown().meta({ description: 'Whatever the provider sends, as JSON.' }),
  responses: { 202: null, 401: Problem, 404: Problem },
});

export const PAYMENT_ROUTES = Object.freeze([
  listPaymentProviders,
  createPaymentProvider,
  getPaymentProvider,
  updatePaymentProvider,
  deletePaymentProvider,
  receivePaymentNotification,
] as const);
