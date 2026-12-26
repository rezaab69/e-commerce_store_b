// Abandoned checkouts in the Admin API (API design §10.2; CHK-010; P6-WP3): carts whose shopper gave
// an email at the checkout and left, what became of the email that brings them back, and the order it
// led to. Whether and when that email is sent is part of the checkout settings (`settings.ts`).
import { z } from 'zod';

import { CartId } from './carts.ts';
import { OrderId } from './checkout.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { Money } from './storefront.ts';
import { StoreId } from './tenancy.ts';

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const ABANDONED_CHECKOUT_STATUSES = ['open', 'recovered', 'completed'] as const;

export const RECOVERY_EMAIL_STATUSES = [
  'pending',
  'queued',
  'sent',
  'failed',
  'no_consent',
  'not_needed',
  'off',
] as const;

const status = z.enum(ABANDONED_CHECKOUT_STATUSES).meta({
  description:
    '`recovered`: an order was made of it after its shopper followed the recovery email. ' +
    '`completed`: an order was made of it without that.',
});

export const AbandonedCheckout = z
  .object({
    id: CartId,
    email: z.string(),
    customerName: z.string().meta({ description: 'As the address names them; may be empty.' }),
    status,
    lines: z.array(
      z.object({
        title: z.string(),
        variantTitle: z.string(),
        quantity: z.int().positive(),
      }),
    ),
    value: Money.meta({
      description: 'Its products at the prices the shopper last saw, before discounts and costs.',
    }),
    recoveryEmail: z.enum(RECOVERY_EMAIL_STATUSES).meta({
      description:
        '`no_consent`: the shopper did not agree to marketing email. `not_needed`: they bought ' +
        'something in the meantime. `off`: the store or its plan ' +
        'sends none.',
    }),
    openedAt: Timestamp.nullable().meta({ description: 'When the link was first followed.' }),
    abandonedAt: Timestamp,
    order: z.object({ id: OrderId, name: z.string(), total: Money }).nullable(),
  })
  .meta({ id: 'AbandonedCheckout', description: 'A checkout that was left (CHK-010).' });

export const listAbandonedCheckouts = defineRoute({
  operationId: 'listAbandonedCheckouts',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/abandoned-checkouts',
  summary: 'List abandoned checkouts',
  description: 'The newest first. One without an order is deleted 90 days after the last visit.',
  tags: ['Orders'],
  permission: 'orders:read',
  params: z.object({ storeId: StoreId }),
  query: z.object({ ...pageQuery, status: status.optional() }),
  responses: {
    200: listOf(AbandonedCheckout),
    401: Problem,
    403: Problem,
    404: Problem,
    422: Problem,
  },
});

export const ABANDONED_CHECKOUT_ROUTES = Object.freeze([listAbandonedCheckouts] as const);
