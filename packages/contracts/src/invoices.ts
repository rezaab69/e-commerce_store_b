// Invoices and packing slips (P6-WP7; ORD-006): how a store numbers its invoices, and the documents
// of an order as PDF files, in the store's language.
import { z } from 'zod';

import { OrderId } from './checkout.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

export const ORDER_DOCUMENT_TYPES = ['invoice', 'packing_slip'] as const;
export const INVOICE_PREFIX_MAX_LENGTH = 20;
export const INVOICE_TEXT_MAX_LENGTH = 1_000;

const invoiceSettings = {
  numbering: z.enum(['order', 'own']).meta({
    description:
      '`order`: an invoice has the number of its order. `own`: invoices are numbered one after ' +
      'another without a gap, where the law asks for it.',
  }),
  prefix: z
    .string()
    .trim()
    .max(INVOICE_PREFIX_MAX_LENGTH)
    .regex(/^[^\p{Cc}]*$/u)
    .meta({ description: 'Before the number of invoices with their own.' }),
  taxId: z
    .string()
    .trim()
    .max(100)
    .regex(/^[^\p{Cc}]*$/u)
    .meta({ description: 'The business’s tax or economic number, as it is printed.' }),
  footer: z.string().trim().max(INVOICE_TEXT_MAX_LENGTH).meta({
    description: 'Plain text at the end of every invoice, such as how to pay.',
  }),
};

export const InvoiceSettings = z
  .object({ ...invoiceSettings, version: z.int().positive() })
  .meta({ id: 'InvoiceSettings', description: 'Settings → Invoices.' });

const storeParams = z.object({ storeId: StoreId });
const INVOICES_PATH = '/admin/v1/stores/{storeId}/settings/invoices';

export const getInvoiceSettings = defineRoute({
  operationId: 'getInvoiceSettings',
  surface: 'admin',
  method: 'GET',
  path: INVOICES_PATH,
  summary: 'Get the settings of invoices',
  tags: ['Settings'],
  permission: 'settings:read',
  versioned: true,
  params: storeParams,
  responses: { 200: InvoiceSettings, 401: Problem, 403: Problem, 404: Problem },
});

export const updateInvoiceSettings = defineRoute({
  operationId: 'updateInvoiceSettings',
  surface: 'admin',
  method: 'PATCH',
  path: INVOICES_PATH,
  summary: 'Update the settings of invoices',
  description:
    'Needs `If-Match` with the version read; 412 with the current settings when they changed ' +
    'since. The settings groups of a store share one version. Invoices made before stay as they are.',
  tags: ['Settings'],
  permission: 'settings:write',
  audit: 'settings.invoices_updated',
  versioned: true,
  params: storeParams,
  body: z.object(invoiceSettings).partial().meta({ id: 'UpdateInvoiceSettingsRequest' }),
  responses: {
    200: InvoiceSettings,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(InvoiceSettings),
    422: Problem,
  },
});

const OrderDocument = z
  .object({
    filename: z.string(),
    contentType: z.literal('application/pdf'),
    content: z.base64().meta({ description: 'The file.' }),
  })
  .meta({ id: 'OrderDocument' });

export const createOrderDocument = defineRoute({
  operationId: 'createOrderDocument',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/orders/{orderId}/documents/{documentType}',
  summary: 'Make a document of an order',
  description:
    'An invoice gets its number and its date the first time, and keeps both. The document says ' +
    'what the order is now.',
  tags: ['Orders'],
  permission: 'orders:read',
  audit: 'order.document_made',
  params: z.object({
    storeId: StoreId,
    orderId: OrderId,
    documentType: z.enum(ORDER_DOCUMENT_TYPES),
  }),
  responses: { 200: OrderDocument, 401: Problem, 403: Problem, 404: Problem },
});

export const INVOICE_SETTINGS_ROUTES = Object.freeze([
  getInvoiceSettings,
  updateInvoiceSettings,
] as const);
export const ORDER_DOCUMENT_ROUTES = Object.freeze([createOrderDocument] as const);
