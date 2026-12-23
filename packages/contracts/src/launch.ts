// Whether a store is ready to sell (API design §10.2; TEN-008): each check looks at the store as it
// is configured now. The setup guide and the launch itself read it (P5-WP9). Beside it, whether the
// store takes real money (PAY-006), which the admin shows on every page.
import { z } from 'zod';

import { PAYMENT_MODES } from './payments.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

/** In the order they are listed. */
export const LAUNCH_CHECKS = ['products', 'payments', 'shipping', 'policies'] as const;

export type LaunchCheck = (typeof LAUNCH_CHECKS)[number];

const LaunchReadiness = z
  .object({
    isReady: z.boolean().meta({ description: 'Whether every check passes.' }),
    checks: z.array(z.object({ check: z.enum(LAUNCH_CHECKS), passed: z.boolean() })).meta({
      description:
        '`products`: a product is active. `payments`: a payment method is on that takes the ' +
        'store’s currency, in test or live mode. `shipping`: the store ships to its own country, ' +
        'or a region of it, at one rate at least. `policies`: every policy has text.',
    }),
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

export const LAUNCH_ROUTES = Object.freeze([getLaunchReadiness, getPaymentMode]);
