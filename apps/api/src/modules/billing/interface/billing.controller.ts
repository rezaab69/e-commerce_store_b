// Settings → Plan & billing in the Admin API (P7-WP2; BIL-002 to BIL-004), behind
// `billing:manage`. The two routes that ask the gateway open their own transactions.
import { Controller, Inject } from '@nestjs/common';
import {
  cancelSubscription,
  changePlan,
  confirmBillingPayment,
  getBilling,
  getBillingDetails,
  getBillingInvoiceDocument,
  listBillingInvoices,
  payBillingInvoice,
  previewPlanChange,
  resumeSubscription,
  type RouteInput,
  type RouteReplyBody,
  updateBillingDetails,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';
import { z } from 'zod';

import { graceEndsAt } from '../domain/dunning.ts';
import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import { pdfkitRenderer } from '../../../runtime/pdf/pdfkit-renderer.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { BillingDetailsRecord, InvoiceRecord } from '../application/billing-ports.ts';
import { invoiceDocumentOf } from '../application/invoice-document.ts';
import type { PlanRecord } from '../application/plan-catalog.ts';
import {
  type BillingView,
  invoiceName,
  type PlanChoice,
  SubscriptionBilling,
} from '../application/subscription-billing.ts';

type BillingBody = RouteReplyBody<typeof getBilling, 200>;
type InvoiceBody = RouteReplyBody<typeof listBillingInvoices, 200>['data'][number];

const SORT = 'issuedAt:desc';
const POSITION = z.tuple([z.iso.datetime(), z.uuid()]);

const instant = (date: Date | null): string | null => date?.toISOString() ?? null;

const planBody = (plan: PlanRecord): BillingBody['plans'][number] => ({
  id: encodeTypeId(ID_PREFIXES.plan, plan.id),
  code: plan.code,
  name: plan.name,
  currency: plan.currencyCode,
  priceMonthly: plan.priceMonthlyAmount,
  priceAnnual: plan.priceAnnualAmount,
  entitlements: plan.entitlements,
});

const invoiceBody = (invoice: InvoiceRecord): InvoiceBody => ({
  id: encodeTypeId(ID_PREFIXES.billingInvoice, invoice.id),
  number: invoiceName(invoice),
  kind: invoice.kind,
  status: invoice.status,
  planName: invoice.planName,
  interval: invoice.interval,
  periodStart: invoice.periodStart.toISOString(),
  periodEnd: invoice.periodEnd.toISOString(),
  currency: invoice.currencyCode,
  subtotal: invoice.subtotalAmount,
  taxPercent: invoice.taxPercent,
  tax: invoice.taxAmount,
  total: invoice.totalAmount,
  credit: invoice.creditAmount,
  due: invoice.dueAmount,
  issuedAt: invoice.issuedAt.toISOString(),
  dueAt: invoice.dueAt.toISOString(),
  paidAt: instant(invoice.paidAt),
});

function billingBody({
  canPay,
  credit,
  openInvoice,
  plans,
  subscription,
}: BillingView): BillingBody {
  const { next } = subscription;
  return {
    subscription: {
      status: subscription.status,
      plan: planBody(subscription.plan),
      interval: subscription.interval,
      trialEndsAt: instant(subscription.trialEndsAt),
      currentPeriodStart: instant(subscription.periodStart),
      currentPeriodEnd: instant(subscription.periodEnd),
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      stopsAt: subscription.status === 'past_due' ? instant(graceEndsAt(subscription)) : null,
      next: next === null ? null : { plan: planBody(next.plan), interval: next.interval },
    },
    plans: plans.map(planBody),
    openInvoice: openInvoice === null ? null : invoiceBody(openInvoice),
    credit: credit === null ? null : { amount: credit.amount, currency: credit.currencyCode },
    canPay,
  };
}

const detailsBody = ({
  address,
  countryCode,
  email,
  legalName,
  taxId,
  version,
}: BillingDetailsRecord): RouteReplyBody<typeof getBillingDetails, 200> => ({
  legalName,
  email,
  taxId,
  address,
  countryCode,
  version,
});

function choiceOf({ interval, planId }: RouteInput<typeof changePlan>['body']): PlanChoice {
  const decoded = decodeTypeId(ID_PREFIXES.plan, planId);
  invariant(decoded.ok, 'The contract allows only plan identifiers');
  return { planId: decoded.value, interval };
}

function invoiceUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.billingInvoice, id);
  invariant(decoded.ok, 'The contract allows only invoice identifiers');
  return decoded.value;
}

@Controller()
export class BillingController {
  readonly #billing: SubscriptionBilling;

  constructor(@Inject(SubscriptionBilling) billing: SubscriptionBilling) {
    this.#billing = billing;
  }

  @Endpoint(getBilling)
  async get(@CurrentStore() { storeId }: StoreContext): Promise<BillingBody> {
    return billingBody(orProblem(await this.#billing.view(storeId)));
  }

  @Endpoint(previewPlanChange)
  async preview(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { body }: RouteInput<typeof previewPlanChange>,
  ): Promise<RouteReplyBody<typeof previewPlanChange, 200>> {
    const { amounts, currencyCode, effect, exceeded, startsAt } = orProblem(
      await this.#billing.preview(storeId, choiceOf(body)),
    );
    return {
      effect,
      startsAt: startsAt.toISOString(),
      currency: currencyCode,
      subtotal: amounts.subtotal.amount,
      tax: amounts.tax.amount,
      credit: amounts.credit.amount,
      due: amounts.due.amount,
      exceeded: [...exceeded],
    };
  }

  @Endpoint(changePlan)
  async choose(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { body }: RouteInput<typeof changePlan>,
  ): Promise<BillingBody> {
    const view = orProblem(await this.#billing.choose(storeId, choiceOf(body)));
    const chosen = view.plans.find(({ id }) => id === choiceOf(body).planId);
    noteAudit({ plan: chosen?.code ?? view.subscription.plan.code, interval: body.interval });
    return billingBody(view);
  }

  @Endpoint(cancelSubscription)
  async cancel(@CurrentStore() { storeId }: StoreContext): Promise<BillingBody> {
    return billingBody(orProblem(await this.#billing.cancel(storeId)));
  }

  @Endpoint(resumeSubscription)
  async resume(@CurrentStore() { storeId }: StoreContext): Promise<BillingBody> {
    return billingBody(orProblem(await this.#billing.resume(storeId)));
  }

  @Endpoint(getBillingDetails)
  async details(
    @CurrentStore() { storeId }: StoreContext,
  ): Promise<RouteReplyBody<typeof getBillingDetails, 200>> {
    return detailsBody(orProblem(await this.#billing.details(storeId)));
  }

  @Endpoint(updateBillingDetails)
  async updateDetails(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { body, expectedVersion }: RouteInput<typeof updateBillingDetails>,
  ): Promise<RouteReplyBody<typeof updateBillingDetails, 200>> {
    const { details, kind } = orProblem(
      await this.#billing.updateDetails(storeId, expectedVersion, body),
    );
    if (kind === 'conflict') versionConflict(detailsBody(details));
    noteAudit({ changed: Object.keys(body) });
    return detailsBody(details);
  }

  @Endpoint(listBillingInvoices)
  async invoices(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { query }: RouteInput<typeof listBillingInvoices>,
  ): Promise<RouteReplyBody<typeof listBillingInvoices, 200>> {
    const position = orProblem(decodeCursor(query.cursor, SORT, POSITION));
    const invoices = await this.#billing.invoices(storeId, {
      limit: query.limit + 1,
      after:
        position === null
          ? null
          : // Verified boundary: the cursor's second value is a UUID by its schema.
            { issuedAt: new Date(position[0]), id: position[1] as Uuid },
    });
    const { data, page } = pageOf(invoices, query.limit, SORT, ({ id, issuedAt }) => [
      issuedAt.toISOString(),
      id,
    ]);
    return { data: data.map(invoiceBody), page };
  }

  @Endpoint(getBillingInvoiceDocument)
  async document(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { params, query }: RouteInput<typeof getBillingInvoiceDocument>,
  ): Promise<RouteReplyBody<typeof getBillingInvoiceDocument, 200>> {
    const invoice = orProblem(await this.#billing.invoice(storeId, invoiceUuid(params.invoiceId)));
    const content = await pdfkitRenderer.render(invoiceDocumentOf(invoice, query.locale ?? 'en'));
    return {
      filename: `${invoiceName(invoice)}.pdf`,
      contentType: 'application/pdf',
      content: Buffer.from(content).toString('base64'),
    };
  }

  @Endpoint(payBillingInvoice, { opensUnits: true })
  async pay(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { params }: RouteInput<typeof payBillingInvoice>,
  ): Promise<RouteReplyBody<typeof payBillingInvoice, 200>> {
    return orProblem(await this.#billing.startPayment(storeId, invoiceUuid(params.invoiceId)));
  }

  @Endpoint(confirmBillingPayment, { opensUnits: true })
  async confirm(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { params }: RouteInput<typeof confirmBillingPayment>,
  ): Promise<RouteReplyBody<typeof confirmBillingPayment, 200>> {
    const outcome = orProblem(await this.#billing.confirm(storeId, invoiceUuid(params.invoiceId)));
    return { outcome, billing: billingBody(orProblem(await this.#billing.view(storeId))) };
  }
}
