// Whether a store is ready to sell (API design §10.2; TEN-008): each check looks at the store as it
// is configured now. The setup guide and the launch itself read it (P5-WP9). Beside it, whether the
// store takes real money (PAY-006), which the admin shows on every page.
import { z } from 'zod';

import { PAYMENT_MODES } from './payments.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { Store, StoreId } from './tenancy.ts';

/** In the order they are listed. */
export const LAUNCH_CHECKS = ['products', 'payments', 'shipping', 'policies'] as const;

export type LaunchCheck = (typeof LAUNCH_CHECKS)[number];

/** What makes a store better, and never keeps it from launching, in the order it is listed. */
export const SETUP_SUGGESTIONS = ['theme', 'domain'] as const;

export type SetupSuggestion = (typeof SETUP_SUGGESTIONS)[number];

const LaunchReadiness = z
  .object({
    isReady: z.boolean().meta({ description: 'Whether every check passes.' }),
    checks: z.array(z.object({ check: z.enum(LAUNCH_CHECKS), passed: z.boolean() })).meta({
      description:
        '`products`: a product is active. `payments`: a payment method is on that takes the ' +
        'store’s currency, in test or live mode. `shipping`: the store ships to its own country, ' +
        'or a region of it, at one rate at least. `policies`: every policy has text.',
    }),
    suggestions: z
      .array(z.object({ suggestion: z.enum(SETUP_SUGGESTIONS), done: z.boolean() }))
      .meta({
        description:
          '`theme`: the published theme was changed or chosen. `domain`: a domain of the ' +
          'merchant’s own is connected. The setup guide shows them; launching does not need them.',
      }),
    isEmailVerified: z.boolean().meta({
      description: 'Whether the caller has verified their email address, which launching needs.',
    }),
    launchedAt: z.iso.datetime({ offset: false, precision: 3 }).nullable(),
  })
  .meta({ id: 'LaunchReadiness' });

export const getLaunchReadiness = defineRoute({
  operationId: 'getLaunchReadiness',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/launch-readiness',
  summary: 'Check whether the store is ready to launch',
  tags: ['Stores'],
  permission: 'store:read',
  params: z.object({ storeId: StoreId }),
  responses: { 200: LaunchReadiness, 401: Problem, 403: Problem, 404: Problem },
});

export const launchStore = defineRoute({
  operationId: 'launchStore',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/launch',
  summary: 'Launch the store',
  description:
    'Opens the store to everybody: records the launch and turns the storefront’s password off. ' +
    '409 while a check does not pass or the caller’s email address is not verified, with one ' +
    'issue for each. A store that was launched before stays as it is.',
  tags: ['Stores'],
  permission: 'store:manage',
  audit: 'store.launched',
  params: z.object({ storeId: StoreId }),
  responses: { 200: Store, 401: Problem, 403: Problem, 404: Problem, 409: Problem },
});

const CloseStoreRequest = z
  .strictObject({
    confirmation: z
      .string()
      .min(1)
      .max(100)
      .meta({ description: 'The handle of the store, typed by the owner.' }),
  })
  .meta({ id: 'CloseStoreRequest' });

export const closeStore = defineRoute({
  operationId: 'closeStore',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/close',
  summary: 'Close the store',
  description:
    'Takes the storefront offline and asks for no more payments. For 30 days the store can be ' +
    'reopened and its data read and exported; then its data is deleted, except what the law ' +
    'requires to be kept. Domains are released at once. 409 while the bank takes a payment for ' +
    'the plan.',
  tags: ['Stores'],
  permission: 'store:close',
  audit: 'store.closed',
  stepUp: true,
  worksWhile: 'suspended',
  params: z.object({ storeId: StoreId }),
  body: CloseStoreRequest,
  responses: {
    200: Store,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const reopenStore = defineRoute({
  operationId: 'reopenStore',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/reopen',
  summary: 'Reopen a closed store',
  description:
    'Within 30 days of closing. The store is `suspended` again when it was, or when it is not ' +
    'paid for. Domains that were connected must be added again.',
  tags: ['Stores'],
  permission: 'store:close',
  audit: 'store.reopened',
  worksWhile: 'closed',
  params: z.object({ storeId: StoreId }),
  responses: { 200: Store, 401: Problem, 403: Problem, 404: Problem, 409: Problem },
});

export const getPaymentMode = defineRoute({
  operationId: 'getPaymentMode',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/payments/mode',
  summary: 'Get whether the store takes real payments',
  description: 'For anyone in the store, who may not see its payment methods.',
  tags: ['Stores'],
  permission: 'store:read',
  params: z.object({ storeId: StoreId }),
  responses: {
    200: z
      .object({
        mode: z
          .enum(PAYMENT_MODES)
          .nullable()
          .meta({
            description:
              '`test` while a payment method that is on takes no real money; `live` while every ' +
              'one that is on does; `null` while none is on.',
          }),
      })
      .meta({ id: 'PaymentModeAnswer' }),
    401: Problem,
    403: Problem,
    404: Problem,
  },
});

export const LAUNCH_ROUTES = Object.freeze([
  getLaunchReadiness,
  launchStore,
  closeStore,
  reopenStore,
  getPaymentMode,
]);
