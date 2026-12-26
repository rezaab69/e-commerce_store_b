// Emails to shoppers and staff in the Admin API (API design §10.2; NTF-001): which there are, how
// each looks for the store, a test of one to oneself, the log of what was sent, and what the
// signed-in member of staff is told about. The sender's name is a group of the settings.
import { z } from 'zod';

import { OrderId } from './checkout.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';

import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Notifications'];

export const NOTIFICATION_TYPES = [
  'order_confirmation',
  'shipping_confirmation',
  'shipping_update',
  'order_cancelled',
  'order_refunded',
  'sign_in_code',
  'staff_new_order',
  'staff_contact_message',
  'abandoned_checkout',
  'order_invoice',
  'ready_for_pickup',
  'staff_capture_reminder',
  'staff_low_stock',
  'review_request',
] as const;

export const NotificationType = z
  .enum(NOTIFICATION_TYPES)
  .meta({ id: 'NotificationType', description: 'What an email is about (NTF-001).' });

export const EMAIL_STATUSES = [
  'queued',
  'sending',
  'sent',
  'failed',
  'bounced',
  'complained',
] as const;

const NotificationTemplate = z
  .object({
    type: NotificationType,
    audience: z.enum(['shopper', 'staff']).meta({ description: 'Who receives it.' }),
    customizedLocales: z.array(z.string()).default([]).meta({
      description: 'The languages in which the store has words of its own for it (NTF-002).',
    }),
  })
  .meta({ id: 'NotificationTemplate' });

const NotificationTemplateList = z
  .object({ data: z.array(NotificationTemplate) })
  .meta({ id: 'NotificationTemplateList' });

/** What a template can name, each only in the emails that know it. */
export const EMAIL_VARIABLES = [
  'store_name',
  'order_name',
  'order_total',
  'customer_name',
  'tracking_company',
  'tracking_number',
  'refund_amount',
  'code',
  'sender_name',
  'sender_email',
  'cart_total',
  'discount_code',
  'pickup_instructions',
  'product_count',
] as const;

export const EMAIL_SUBJECT_MAX_LENGTH = 200;
export const EMAIL_TITLE_MAX_LENGTH = 200;
export const EMAIL_BODY_MAX_LENGTH = 5_000;

const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\u2028\u2029]*$/u);

const emailText = {
  subject: oneLine(EMAIL_SUBJECT_MAX_LENGTH).meta({ examples: ['Order {{order_name}} confirmed'] }),
  title: oneLine(EMAIL_TITLE_MAX_LENGTH).meta({ description: 'The heading.' }),
  body: z
    .string()
    .trim()
    .min(1)
    .max(EMAIL_BODY_MAX_LENGTH)
    .meta({
      description:
        'Plain text; an empty line begins a paragraph. A paragraph with a variable that has no ' +
        'value is left out.',
    }),
};

export const EmailText = z.object(emailText).meta({
  id: 'EmailText',
  description:
    'The words of an email. `{{variable}}` is replaced by its value; nothing else is read. An ' +
    'unknown variable answers 422 with `unknown_variable`, one that is written wrongly with ' +
    '`malformed_variable`.',
});

export const EmailTemplate = z
  .object({
    type: NotificationType,
    locale: z.string(),
    ...emailText,
    isCustomized: z.boolean().meta({ description: 'Whether these are the store’s own words.' }),
    variables: z.array(z.enum(EMAIL_VARIABLES)).meta({ description: 'What this email can name.' }),
    version: z.int().positive(),
    updatedAt: z.iso.datetime({ offset: false, precision: 3 }).nullable(),
  })
  .meta({
    id: 'EmailTemplate',
    description: 'The words of an email in one language: the store’s own, or the default.',
  });

export const NotificationPreview = z
  .object({
    type: NotificationType,
    from: z.string().meta({ description: 'The name of the sender.' }),
    replyTo: z.string().meta({ description: 'Where an answer goes; empty for nowhere.' }),
    subject: z.string(),
    html: z.string().meta({
      description: 'A whole HTML document. Show it isolated from your own page.',
    }),
    text: z.string(),
  })
  .meta({ id: 'NotificationPreview', description: 'An email as sent, with made-up contents.' });

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const EmailMessage = z
  .object({
    id: typeIdSchema('emailMessage'),
    type: NotificationType,
    test: z.boolean().meta({ description: 'Whether staff sent it to themselves as a test.' }),
    to: z.string(),
    subject: z.string().nullable().meta({ description: 'Null until it was written.' }),
    status: z.enum(EMAIL_STATUSES).meta({
      description:
        '`sent`: the mail server accepted it. `failed`: it refused it, or did not answer after ' +
        'several attempts. `bounced`: it came back. `complained`: the recipient called it spam.',
    }),
    error: z.string().nullable().meta({ description: 'What the mail server said.' }),
    orderId: OrderId.nullable(),
    createdAt: Timestamp,
    sentAt: Timestamp.nullable(),
  })
  .meta({ id: 'EmailMessage', description: 'An email of the store, kept for 90 days.' });

export const NotificationPreferences = z
  .object({
    newOrder: z.boolean().meta({ description: 'An email for every new order.' }),
    lowStock: z.boolean().meta({
      description: 'One email a day about what is running out (INV-005).',
    }),
  })
  .meta({
    id: 'NotificationPreferences',
    description:
      'What the caller is told about. Owners start with everything, others with nothing.',
  });

const storeParams = z.object({ storeId: StoreId });
const typeParams = z.object({ storeId: StoreId, type: NotificationType });
const TemplateLocale = z
  .string()
  .min(2)
  .max(35)
  .regex(/^[A-Za-z0-9-]+$/)
  .meta({ description: 'BCP 47 language.', examples: ['fa'] });
const localeParams = typeParams.extend({ locale: TemplateLocale });
const NOTIFICATIONS_PATH = '/admin/v1/stores/{storeId}/notifications';
const TEMPLATE_PATH = `${NOTIFICATIONS_PATH}/templates/{type}/locales/{locale}`;
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listNotificationTemplates = defineRoute({
  operationId: 'listNotificationTemplates',
  surface: 'admin',
  method: 'GET',
  path: `${NOTIFICATIONS_PATH}/templates`,
  summary: 'List the emails a store sends',
  tags,
  permission: 'settings:read',
  params: storeParams,
  responses: { 200: NotificationTemplateList, ...refusals },
});

export const previewNotification = defineRoute({
  operationId: 'previewNotification',
  surface: 'admin',
  method: 'GET',
  path: `${NOTIFICATIONS_PATH}/templates/{type}/preview`,
  summary: 'Preview an email',
  description: 'With the store’s name, logo, color and language, and a made-up order.',
  tags,
  permission: 'settings:read',
  params: typeParams,
  query: z.object({ locale: TemplateLocale.optional() }),
  responses: { 200: NotificationPreview, ...refusals, 422: Problem },
});

export const previewEmailTemplate = defineRoute({
  operationId: 'previewEmailTemplate',
  surface: 'admin',
  method: 'POST',
  path: `${TEMPLATE_PATH}/preview`,
  summary: 'Preview an email with other words',
  description: 'Nothing is saved.',
  tags,
  permission: 'settings:read',
  changesNothing: true,
  params: localeParams,
  body: EmailText,
  responses: { 200: NotificationPreview, ...refusals, 422: Problem },
});

export const getEmailTemplate = defineRoute({
  operationId: 'getEmailTemplate',
  surface: 'admin',
  method: 'GET',
  path: TEMPLATE_PATH,
  summary: 'Get the words of an email',
  description: 'In a language without words of the store’s own: the default, at version 1.',
  tags,
  permission: 'settings:read',
  versioned: true,
  params: localeParams,
  responses: { 200: EmailTemplate, ...refusals, 422: Problem },
});

export const replaceEmailTemplate = defineRoute({
  operationId: 'replaceEmailTemplate',
  surface: 'admin',
  method: 'PUT',
  path: TEMPLATE_PATH,
  summary: 'Write an email in the store’s own words',
  description: 'Needs `If-Match`. Emails sent from now on have them.',
  tags,
  permission: 'settings:write',
  audit: 'notification_template.updated',
  versioned: true,
  params: localeParams,
  body: EmailText,
  responses: {
    200: EmailTemplate,
    ...refusals,
    412: versionConflictOf(EmailTemplate),
    422: Problem,
  },
});

export const restoreEmailTemplate = defineRoute({
  operationId: 'restoreEmailTemplate',
  surface: 'admin',
  method: 'DELETE',
  path: TEMPLATE_PATH,
  summary: 'Restore the default words of an email',
  description: 'Answers the default. Again, it changes nothing.',
  tags,
  permission: 'settings:write',
  audit: 'notification_template.restored',
  params: localeParams,
  responses: { 200: EmailTemplate, ...refusals, 422: Problem },
});

export const sendTestNotification = defineRoute({
  operationId: 'sendTestNotification',
  surface: 'admin',
  method: 'POST',
  path: `${NOTIFICATIONS_PATH}/templates/{type}/test`,
  summary: 'Send a test of an email to yourself',
  description: 'It goes to the caller’s own address and nowhere else, as the preview shows it.',
  tags,
  permission: 'settings:write',
  audit: 'notification.test_sent',
  params: typeParams,
  query: z.object({ locale: TemplateLocale.optional() }),
  responses: { 200: EmailMessage, ...refusals, 422: Problem },
});

export const listEmailMessages = defineRoute({
  operationId: 'listEmailMessages',
  surface: 'admin',
  method: 'GET',
  path: `${NOTIFICATIONS_PATH}/messages`,
  summary: 'List the emails that were sent',
  description: 'The newest first, for 90 days.',
  tags,
  permission: 'orders:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    status: z.enum(EMAIL_STATUSES).optional(),
    type: NotificationType.optional(),
  }),
  responses: { 200: listOf(EmailMessage), ...refusals, 422: Problem },
});

export const getNotificationPreferences = defineRoute({
  operationId: 'getNotificationPreferences',
  surface: 'admin',
  method: 'GET',
  path: `${NOTIFICATIONS_PATH}/preferences`,
  summary: 'Get what you are told about',
  tags,
  permission: 'orders:read',
  params: storeParams,
  responses: { 200: NotificationPreferences, ...refusals },
});

export const updateNotificationPreferences = defineRoute({
  operationId: 'updateNotificationPreferences',
  surface: 'admin',
  method: 'PUT',
  path: `${NOTIFICATIONS_PATH}/preferences`,
  summary: 'Choose what you are told about',
  tags,
  permission: 'orders:read',
  audit: 'notification_preferences.updated',
  params: storeParams,
  body: NotificationPreferences.partial({ lowStock: true }).meta({
    id: 'UpdateNotificationPreferencesRequest',
    description: 'What is left out stays as it is.',
  }),
  responses: { 200: NotificationPreferences, ...refusals, 422: Problem },
});

export const NOTIFICATION_ROUTES = Object.freeze([
  listNotificationTemplates,
  previewNotification,
  previewEmailTemplate,
  getEmailTemplate,
  replaceEmailTemplate,
  restoreEmailTemplate,
  sendTestNotification,
  listEmailMessages,
  getNotificationPreferences,
  updateNotificationPreferences,
] as const);
