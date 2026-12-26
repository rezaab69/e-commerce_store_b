// What a store pays the platform (P7-WP2; BIL-002 to BIL-004; ADR-025): its subscription, the plans
// it can have, the organization's billing details, and invoices, each paid on the bank's page.
// Amounts are integers in the minor units of the `currency` beside them.
import { z } from 'zod';

import { EmailAddress } from './auth.ts';
import { Entitlements } from './entitlements.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

export const BILLING_INTERVALS = ['month', 'year'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const SUBSCRIPTION_STATUSES = ['trialing', 'active', 'past_due', 'canceled'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const BILLING_INVOICE_STATUSES = ['open', 'paid', 'void'] as const;
export const BILLING_INVOICE_KINDS = ['start', 'renewal', 'upgrade', 'interval'] as const;

export const PlanId = typeIdSchema('plan');
export const BillingInvoiceId = typeIdSchema('billingInvoice');

const amount = z.int().nonnegative();
const currency = z.string().length(3);
const moment = z.iso.datetime();

const Plan = z
  .object({
    id: PlanId,
    code: z.string(),
    name: z.string(),
    currency,
    priceMonthly: amount,
    priceAnnual: amount,
    entitlements: Entitlements,
  })
  .meta({ id: 'BillingPlan', description: 'One version of a plan; its price never changes.' });

const Subscription = z
  .object({
    status: z.enum(SUBSCRIPTION_STATUSES),
    plan: Plan,
    interval: z.enum(BILLING_INTERVALS).nullable().meta({ description: '`null` while trialing.' }),
    trialEndsAt: moment.nullable(),
    currentPeriodStart: moment.nullable(),
    currentPeriodEnd: moment.nullable(),
    cancelAtPeriodEnd: z.boolean(),
    stopsAt: moment.nullable().meta({
      description: 'While payment is overdue: when the store is suspended unless it is paid for.',
    }),
    next: z
      .object({ plan: Plan, interval: z.enum(BILLING_INTERVALS) })
      .nullable()
      .meta({ description: 'What the next period changes to, when it is not the same.' }),
  })
  .meta({ id: 'BillingSubscription' });

export const BillingInvoice = z
  .object({
    id: BillingInvoiceId,
    number: z.string().meta({ description: 'Such as `SB-2027-000042`, without a gap.' }),
    kind: z.enum(BILLING_INVOICE_KINDS),
    status: z.enum(BILLING_INVOICE_STATUSES),
    planName: z.string(),
    interval: z.enum(BILLING_INTERVALS),
    periodStart: moment,
    periodEnd: moment,
    currency,
    subtotal: amount,
    taxPercent: z.string().nullable().meta({ description: 'Such as `10`; `null` without tax.' }),
    tax: amount,
    total: amount,
    credit: amount.meta({ description: 'The part paid with the organization’s credit.' }),
    due: amount.meta({ description: 'What was left to pay at the bank.' }),
    issuedAt: moment,
    dueAt: moment,
    paidAt: moment.nullable(),
  })
  .meta({ id: 'BillingInvoice' });

export const Billing = z
  .object({
    subscription: Subscription,
    plans: z.array(Plan).meta({ description: 'The plans that can be chosen, the cheapest first.' }),
    openInvoice: BillingInvoice.nullable().meta({ description: 'The invoice waiting to be paid.' }),
    credit: z
      .object({ amount, currency })
      .nullable()
      .meta({ description: 'The organization’s credit, used before the bank is asked.' }),
    canPay: z.boolean().meta({ description: 'Whether the platform can take payments now.' }),
  })
  .meta({ id: 'Billing' });

export const BillingDetails = z
  .object({
    legalName: z.string(),
    email: z.string().meta({ description: 'Where invoices and reminders go.' }),
    taxId: z.string(),
    address: z.string(),
    countryCode: z.string(),
    version: z.int().positive(),
  })
  .meta({ id: 'BillingDetails', description: 'Whom invoices are made out to.' });

const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\p{Cc}]*$/u);

const ChangePlanRequest = z
  .strictObject({ planId: PlanId, interval: z.enum(BILLING_INTERVALS) })
  .meta({ id: 'ChangePlanRequest' });

export const PlanChangePreview = z
  .object({
    effect: z.enum(['on_payment', 'at_period_end', 'none']).meta({
      description:
        '`on_payment`: as soon as its invoice is paid. `at_period_end`: with the next period. ' +
        '`none`: it is what the store has.',
    }),
    startsAt: moment,
    currency,
    subtotal: amount,
    tax: amount,
    credit: amount,
    due: amount.meta({ description: 'To pay now; zero when the change waits for the period.' }),
    exceeded: z.array(z.string()).meta({
      description: 'The limits of the new plan that the store is over. Nothing is deleted.',
    }),
  })
  .meta({ id: 'PlanChangePreview' });

const tags = ['Billing'];
const storeParams = z.object({ storeId: StoreId });
const invoiceParams = storeParams.extend({ invoiceId: BillingInvoiceId });
const refusals = { 401: Problem, 403: Problem, 404: Problem } as const;
const BILLING_PATH = '/admin/v1/stores/{storeId}/billing';
const ONE_INVOICE_PATH = `${BILLING_PATH}/invoices/{invoiceId}`;

export const getBilling = defineRoute({
  operationId: 'getBilling',
  surface: 'admin',
  method: 'GET',
  path: BILLING_PATH,
  summary: 'Get the store’s subscription and the plans it can have',
  tags,
  permission: 'billing:manage',
  params: storeParams,
  responses: { 200: Billing, ...refusals },
});

export const previewPlanChange = defineRoute({
  operationId: 'previewPlanChange',
  surface: 'admin',
  method: 'POST',
  path: `${BILLING_PATH}/plan/preview`,
  summary: 'See what another plan would cost now',
  tags,
  permission: 'billing:manage',
  changesNothing: true,
  idempotency: 'never',
  params: storeParams,
  body: ChangePlanRequest,
  responses: { 200: PlanChangePreview, ...refusals, 422: Problem },
});

export const changePlan = defineRoute({
  operationId: 'changePlan',
  surface: 'admin',
  method: 'POST',
  path: `${BILLING_PATH}/plan`,
  summary: 'Choose a plan',
  description:
    'From a trial, to a dearer plan, or from a month to a year: makes an invoice, and the plan ' +
    'applies when it is paid (`openInvoice`). Otherwise the next period changes. Choosing again ' +
    'replaces an earlier choice that is not paid. A trial, or a cancellation, ends by paying.',
  tags,
  permission: 'billing:manage',
  audit: 'subscription.plan_chosen',
  worksWhile: 'suspended',
  params: storeParams,
  body: ChangePlanRequest,
  responses: { 200: Billing, ...refusals, 409: Problem, 422: Problem },
});

export const cancelSubscription = defineRoute({
  operationId: 'cancelSubscription',
  surface: 'admin',
  method: 'POST',
  path: `${BILLING_PATH}/cancel`,
  summary: 'Cancel at the end of the period',
  tags,
  permission: 'billing:manage',
  audit: 'subscription.cancellation_requested',
  worksWhile: 'suspended',
  params: storeParams,
  responses: { 200: Billing, ...refusals, 409: Problem },
});

export const resumeSubscription = defineRoute({
  operationId: 'resumeSubscription',
  surface: 'admin',
  method: 'POST',
  path: `${BILLING_PATH}/resume`,
  summary: 'Take a cancellation back before the period ends',
  tags,
  permission: 'billing:manage',
  audit: 'subscription.resumed',
  worksWhile: 'suspended',
  params: storeParams,
  responses: { 200: Billing, ...refusals, 409: Problem },
});

export const getBillingDetails = defineRoute({
  operationId: 'getBillingDetails',
  surface: 'admin',
  method: 'GET',
  path: `${BILLING_PATH}/details`,
  summary: 'Get whom invoices are made out to',
  tags,
  permission: 'billing:manage',
  versioned: true,
  params: storeParams,
  responses: { 200: BillingDetails, ...refusals },
});

export const updateBillingDetails = defineRoute({
  operationId: 'updateBillingDetails',
  surface: 'admin',
  method: 'PATCH',
  path: `${BILLING_PATH}/details`,
  summary: 'Change whom invoices are made out to',
  description:
    'For every store of the organization. Invoices made before keep what they say. Needs ' +
    '`If-Match` with the version read.',
  tags,
  permission: 'billing:manage',
  audit: 'billing_details.updated',
  worksWhile: 'suspended',
  versioned: true,
  params: storeParams,
  body: z
    .object({
      legalName: line(200),
      email: EmailAddress,
      taxId: line(100),
      address: z.string().trim().max(500),
      countryCode: z.string().regex(/^[A-Z]{2}$/),
    })
    .partial()
    .meta({ id: 'UpdateBillingDetailsRequest' }),
  responses: {
    200: BillingDetails,
    ...refusals,
    412: versionConflictOf(BillingDetails),
    422: Problem,
  },
});

export const listBillingInvoices = defineRoute({
  operationId: 'listBillingInvoices',
  surface: 'admin',
  method: 'GET',
  path: `${BILLING_PATH}/invoices`,
  summary: 'List the store’s invoices, the newest first',
  tags,
  permission: 'billing:manage',
  params: storeParams,
  query: z.object(pageQuery),
  responses: { 200: listOf(BillingInvoice), ...refusals, 422: Problem },
});

export const getBillingInvoiceDocument = defineRoute({
  operationId: 'getBillingInvoiceDocument',
  surface: 'admin',
  method: 'GET',
  path: `${ONE_INVOICE_PATH}/document`,
  summary: 'Get an invoice, or the receipt once it is paid, as a PDF file',
  tags,
  permission: 'billing:manage',
  params: invoiceParams,
  query: z.object({
    locale: z
      .string()
      .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
      .max(35)
      .optional()
      .meta({ description: 'The language it is written in; English when there is none of it.' }),
  }),
  responses: {
    200: z
      .object({
        filename: z.string(),
        contentType: z.literal('application/pdf'),
        content: z.base64(),
      })
      .meta({ id: 'BillingInvoiceDocument' }),
    ...refusals,
    422: Problem,
  },
});

export const payBillingInvoice = defineRoute({
  operationId: 'payBillingInvoice',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_INVOICE_PATH}/payment`,
  summary: 'Go to the bank’s page to pay an invoice',
  description:
    'Answers where to send the browser. It comes back to Settings → Plan & billing, which calls ' +
    '`confirmBillingPayment`. 409 when the invoice is not open; 503 when the bank’s gateway does ' +
    'not answer.',
  tags,
  permission: 'billing:manage',
  // The payment is recorded when it is made, by whoever finds it: this only opens a page.
  changesNothing: true,
  idempotency: 'never',
  params: invoiceParams,
  responses: {
    200: z.object({ redirectUrl: z.url() }).meta({ id: 'BillingPaymentPage' }),
    ...refusals,
    409: Problem,
    503: Problem,
  },
});

export const confirmBillingPayment = defineRoute({
  operationId: 'confirmBillingPayment',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_INVOICE_PATH}/payment/confirm`,
  summary: 'Find out what became of an invoice’s payment',
  description:
    'Asks the gateway, takes the money of a payment that was made, and applies what it paid for. ' +
    'Can be called again: a paid invoice stays paid. The worker does the same for a browser that ' +
    'never comes back.',
  tags,
  permission: 'billing:manage',
  changesNothing: true,
  idempotency: 'never',
  params: invoiceParams,
  responses: {
    200: z
      .object({
        outcome: z.enum(['paid', 'pending', 'failed']),
        billing: Billing,
      })
      .meta({ id: 'BillingPaymentOutcome' }),
    ...refusals,
    503: Problem,
  },
});

export const BILLING_ROUTES = Object.freeze([
  getBilling,
  previewPlanChange,
  changePlan,
  cancelSubscription,
  resumeSubscription,
  getBillingDetails,
  updateBillingDetails,
  listBillingInvoices,
  getBillingInvoiceDocument,
  payBillingInvoice,
  confirmBillingPayment,
] as const);
