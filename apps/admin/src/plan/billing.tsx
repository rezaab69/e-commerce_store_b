// Settings → Plan & billing (P7.2.6; BIL-002 to BIL-004): the subscription, the plans, whom
// invoices are made out to, and the invoices. Paying happens on the bank's page; the browser comes
// back here with the invoice in its address, and only then is the payment looked at.
import { isCurrencyCode, money } from '@sb/core';
import { countryOptions } from '@sb/i18n';
import { BILLING_INTERVALS, type BillingInterval } from '@sb/contracts';
import {
  Badge,
  type BadgeTone,
  Banner,
  Button,
  ConfirmDialog,
  LoadingState,
  SelectField,
  Skeleton,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import {
  type AdminApi,
  type Answer,
  billingDetailsQuery,
  billingQuery,
  type MeStore,
} from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { saveFile } from '../components/save-file.ts';
import { problemMeta, useDescribeError, useDescribeFailure } from '../errors.ts';
import { SettingsForm } from '../settings/settings-form.tsx';
import { LoadFailed } from '../settings/settings-page.tsx';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import { leaveFor } from '../components/leave.ts';
import { limitOf, limitText } from './usage.tsx';

type Billing = Answer<'getBilling'>;
type Plan = Billing['plans'][number];
type Invoice = Answer<'listBillingInvoices'>['data'][number];
type Details = Answer<'getBillingDetails'>;

interface OfStore {
  readonly api: AdminApi;
  readonly store: MeStore;
}

const SHOWN_LIMITS = ['products.max', 'staff.max', 'storage.max_bytes'] as const;

const STATUS_TONES: Readonly<Record<Billing['subscription']['status'], BadgeTone>> = {
  trialing: 'neutral',
  active: 'success',
  past_due: 'danger',
  canceled: 'warning',
};

const INVOICE_TONES: Readonly<Record<Invoice['status'], BadgeTone>> = {
  open: 'warning',
  paid: 'success',
  void: 'neutral',
};

const STATUS_KEYS = {
  trialing: 'trialing',
  active: 'active',
  past_due: 'pastDue',
  canceled: 'canceled',
} as const satisfies Readonly<Record<Billing['subscription']['status'], string>>;

/** An amount in the currency of the plans, which is not the store's. */
function useAmount(): (amount: number, currency: string) => string {
  const formatters = useStoreFormatters();
  return (amount, currency) =>
    isCurrencyCode(currency) ? formatters.money(money(amount, currency)) : '';
}

function useDay(): (instant: string) => string {
  const formatters = useStoreFormatters();
  return (instant) => formatters.date(new Date(instant), 'long');
}

/** What the last change of the subscription answered replaces what was known. */
function useApplied({ store }: Pick<OfStore, 'store'>): (billing: Billing) => Promise<void> {
  const queryClient = useQueryClient();
  return async (billing) => {
    queryClient.setQueryData(['stores', store.id, 'billing'], billing);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'billing-invoices'] }),
      queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'usage'] }),
    ]);
  };
}

/** Sends the browser to the bank's page of an invoice. */
function usePay({ api, store }: OfStore) {
  const t = useTranslations('admin.billing');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  return useMutation({
    mutationFn: (invoiceId: string) =>
      api.payBillingInvoice({ params: { storeId: store.id, invoiceId } }),
    meta: { failures: 'local' },
    onSuccess: ({ redirectUrl }) => {
      leaveFor(redirectUrl);
    },
    onError: (error) => {
      toast({ title: t('pay.failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
}

/** Nothing was paid, and the invoice still waits. */
function NotPaid({
  onDone,
  ...common
}: OfStore & { readonly billing: Billing; readonly onDone: () => void }): JSX.Element {
  const t = useTranslations('admin.billing.returned');
  return (
    <>
      <Banner
        tone="danger"
        title={t('failed')}
        description={t('failedHelp')}
        action={
          <Button variant="secondary" size="sm" onClick={onDone}>
            {t('close')}
          </Button>
        }
      />
      <OpenInvoice {...common} />
    </>
  );
}

/**
 * Asks what became of the payment the browser comes back from, once, and says it. The worker asks
 * too, so a page that is closed here loses nothing.
 */
function ReturnedPayment({
  api,
  store,
  billing,
  invoiceId,
  onDone,
}: OfStore & {
  readonly billing: Billing;
  readonly invoiceId: string;
  readonly onDone: () => void;
}): JSX.Element {
  const t = useTranslations('admin.billing.returned');
  const describeFailure = useDescribeFailure();
  const applied = useApplied({ store });
  const asked = useRef(false);
  const { data, error, isError, isPending, mutate } = useMutation({
    mutationFn: () => api.confirmBillingPayment({ params: { storeId: store.id, invoiceId } }),
    meta: { failures: 'local' },
    onSuccess: (answer) => applied(answer.billing),
  });
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    mutate();
  }, [mutate]);

  const again = (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => {
        mutate();
      }}
    >
      {t('askAgain')}
    </Button>
  );
  const close = (
    <Button variant="secondary" size="sm" onClick={onDone}>
      {t('close')}
    </Button>
  );
  if (isError) {
    return (
      <Banner
        tone="warning"
        title={t('unknown')}
        description={describeFailure(error)}
        action={again}
      />
    );
  }
  if (isPending || data === undefined) {
    return <Banner title={t('asking')} description={t('askingHelp')} role="status" />;
  }
  switch (data.outcome) {
    case 'paid':
      return <Banner title={t('paid')} description={t('paidHelp')} action={close} role="status" />;
    case 'pending':
      return (
        <Banner tone="warning" title={t('pending')} description={t('pendingHelp')} action={again} />
      );
    case 'failed':
      return <NotPaid api={api} store={store} billing={billing} onDone={onDone} />;
  }
}

function OpenInvoice({
  api,
  store,
  billing,
}: OfStore & { readonly billing: Billing }): JSX.Element | null {
  const t = useTranslations('admin.billing');
  const amount = useAmount();
  const day = useDay();
  const pay = usePay({ api, store });
  const { canPay, openInvoice: invoice } = billing;
  if (invoice === null) return null;
  return (
    <Banner
      tone={billing.subscription.status === 'past_due' ? 'danger' : 'warning'}
      title={t('open.title', {
        number: invoice.number,
        amount: amount(invoice.due, invoice.currency),
      })}
      description={
        canPay
          ? t(`open.kinds.${invoice.kind}`, { plan: invoice.planName, date: day(invoice.dueAt) })
          : t('open.cannotPay')
      }
      action={
        canPay ? (
          <Button
            size="sm"
            disabled={pay.isPending || pay.isSuccess}
            onClick={() => {
              pay.mutate(invoice.id);
            }}
          >
            {t('pay.action')}
          </Button>
        ) : null
      }
    />
  );
}

function CurrentPlan({
  api,
  store,
  billing,
}: OfStore & { readonly billing: Billing }): JSX.Element {
  const t = useTranslations('admin.billing');
  const tDialog = useTranslations('ui.dialog');
  const amount = useAmount();
  const day = useDay();
  const toast = useToast();
  const applied = useApplied({ store });
  const describeFailure = useDescribeFailure();
  const [isCanceling, setCanceling] = useState(false);
  const { credit, subscription } = billing;
  const { cancelAtPeriodEnd, currentPeriodEnd, interval, next, plan, status } = subscription;
  const change = useMutation({
    mutationFn: (action: 'cancel' | 'resume') => {
      const params = { storeId: store.id };
      return action === 'cancel'
        ? api.cancelSubscription({ params })
        : api.resumeSubscription({ params });
    },
    meta: { failures: 'local' },
    onSuccess: async (changed) => {
      await applied(changed);
      setCanceling(false);
    },
    onError: (error) => {
      toast({ title: t('changeFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const facts: string[] = [];
  if (interval !== null) {
    const price = interval === 'month' ? plan.priceMonthly : plan.priceAnnual;
    facts.push(t(`prices.${interval}`, { amount: amount(price, plan.currency) }));
  }
  if (status === 'trialing' && subscription.trialEndsAt !== null) {
    facts.push(t('current.trialEnds', { date: day(subscription.trialEndsAt) }));
  }
  if (currentPeriodEnd !== null) {
    const date = day(currentPeriodEnd);
    if (status === 'past_due') facts.push(t('current.pastDue', { date }));
    else if (status === 'canceled') facts.push(t('current.ended', { date }));
    else if (cancelAtPeriodEnd) facts.push(t('current.ends', { date }));
    else if (next !== null) facts.push(t('current.changes', { date, plan: next.plan.name }));
    else facts.push(t('current.renews', { date }));
  }
  if (subscription.stopsAt !== null) {
    facts.push(t('current.stops', { date: day(subscription.stopsAt) }));
  }
  if (credit !== null) {
    facts.push(t('current.credit', { amount: amount(credit.amount, credit.currency) }));
  }

  return (
    <Section
      title={t('current.title')}
      actions={
        status !== 'active' ? null : cancelAtPeriodEnd ? (
          <Button
            variant="secondary"
            disabled={change.isPending}
            onClick={() => {
              change.mutate('resume');
            }}
          >
            {t('resume.action')}
          </Button>
        ) : (
          <Button
            variant="secondary"
            onClick={() => {
              setCanceling(true);
            }}
          >
            {t('cancel.action')}
          </Button>
        )
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-semibold">{plan.name}</span>
        <Badge tone={STATUS_TONES[status]}>{t(`statuses.${STATUS_KEYS[status]}`)}</Badge>
      </div>
      <ul className="flex flex-col gap-1 text-sm text-fg-muted">
        {facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
      <ConfirmDialog
        open={isCanceling}
        onOpenChange={setCanceling}
        title={t('cancel.title', { plan: plan.name })}
        description={t('cancel.description', {
          date: currentPeriodEnd === null ? '' : day(currentPeriodEnd),
        })}
        confirmLabel={t('cancel.confirm')}
        cancelLabel={t('cancel.keep')}
        closeLabel={tDialog('close')}
        pending={change.isPending}
        onConfirm={() => {
          change.mutate('cancel');
        }}
      />
    </Section>
  );
}

/** What a choice costs and when it starts, before it is made. */
function ConfirmPlan({
  api,
  store,
  plan,
  interval,
  onClose,
}: OfStore & {
  readonly plan: Plan;
  readonly interval: BillingInterval;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.billing');
  const tUsage = useTranslations('admin.plan.usage.limits');
  const tLists = useTranslations('admin.lists');
  const tDialog = useTranslations('ui.dialog');
  const amount = useAmount();
  const day = useDay();
  const toast = useToast();
  const applied = useApplied({ store });
  const describeFailure = useDescribeFailure();
  const body = { planId: plan.id, interval };
  const params = { storeId: store.id };
  const preview = useQuery({
    queryKey: ['stores', store.id, 'plan-preview', body],
    queryFn: () => api.previewPlanChange({ params, body }),
    staleTime: 0,
    gcTime: 0,
  });
  const pay = usePay({ api, store });
  const choose = useMutation({
    mutationFn: () => api.changePlan({ params, body }),
    meta: { failures: 'local' },
    onSuccess: async (billing) => {
      await applied(billing);
      if (billing.openInvoice !== null && billing.canPay && preview.data?.effect === 'on_payment') {
        pay.mutate(billing.openInvoice.id, { onError: onClose });
        return;
      }
      toast({ title: t('choose.done'), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      toast({
        title: t('changeFailed'),
        description:
          problemMeta(error, 'reason') === 'payment_under_way'
            ? t('choose.paymentUnderWay')
            : describeFailure(error),
        tone: 'danger',
      });
    },
  });
  const { data } = preview;
  const isBusy = choose.isPending || pay.isPending || pay.isSuccess;

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      tone="primary"
      title={t('choose.title', { plan: plan.name })}
      description={
        preview.isError ? (
          describeFailure(preview.error)
        ) : data === undefined ? (
          t('choose.loading')
        ) : (
          <span className="flex flex-col gap-2">
            <span>
              {data.effect === 'on_payment'
                ? t('choose.onPayment', { date: day(data.startsAt) })
                : t('choose.atPeriodEnd', { date: day(data.startsAt) })}
            </span>
            {data.effect === 'on_payment' ? (
              <span>
                {t('choose.amounts', {
                  subtotal: amount(data.subtotal, data.currency),
                  tax: amount(data.tax, data.currency),
                  hasTax: data.tax > 0 ? 'yes' : 'no',
                  credit: amount(data.credit, data.currency),
                  hasCredit: data.credit > 0 ? 'yes' : 'no',
                })}{' '}
                <strong>{t('choose.due', { amount: amount(data.due, data.currency) })}</strong>
              </span>
            ) : null}
            {data.exceeded.length === 0 ? null : (
              <span>
                {t('choose.exceeded', {
                  limits: data.exceeded
                    .map((key) => limitOf(key))
                    .filter((key) => key !== null)
                    .map((key) => tUsage(key))
                    .join(', '),
                })}
              </span>
            )}
          </span>
        )
      }
      confirmLabel={
        data?.effect === 'on_payment' && data.due > 0 ? t('choose.pay') : t('choose.confirm')
      }
      cancelLabel={tLists('cancel')}
      closeLabel={tDialog('close')}
      pending={isBusy || data === undefined}
      onConfirm={() => {
        choose.mutate();
      }}
    />
  );
}

function PlanCard({
  billing,
  plan,
  interval,
  onChoose,
}: {
  readonly billing: Billing;
  readonly plan: Plan;
  readonly interval: BillingInterval;
  readonly onChoose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.billing');
  const tLimits = useTranslations('admin.plan.usage.limits');
  const amount = useAmount();
  const locale = useLocale();
  const { subscription } = billing;
  const isRunning = subscription.status === 'active' && subscription.plan.id === plan.id;
  const isCurrent = isRunning && subscription.interval === interval && subscription.next === null;
  const price = interval === 'month' ? plan.priceMonthly : plan.priceAnnual;
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised shadow-sm p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{plan.name}</h3>
        {isCurrent ? <Badge tone="success">{t('plans.current')}</Badge> : null}
      </div>
      <p>{t(`prices.${interval}`, { amount: amount(price, plan.currency) })}</p>
      <ul className="flex flex-1 flex-col gap-1 text-sm text-fg-muted">
        {SHOWN_LIMITS.map((key) => {
          const limit = plan.entitlements[key];
          return (
            <li key={key}>
              {t('plans.limit', {
                name: tLimits(limitOf(key) ?? 'products'),
                limit: limit === null ? t('plans.unlimited') : limitText(key, limit, locale),
              })}
            </li>
          );
        })}
      </ul>
      <Button
        variant="secondary"
        disabled={isCurrent}
        aria-label={t('plans.chooseNamed', { plan: plan.name })}
        onClick={onChoose}
      >
        {t('plans.choose')}
      </Button>
    </li>
  );
}

function PlansSection({
  api,
  store,
  billing,
}: OfStore & { readonly billing: Billing }): JSX.Element {
  const t = useTranslations('admin.billing');
  const [interval, setInterval] = useState<BillingInterval>(
    billing.subscription.interval ?? 'month',
  );
  const [chosen, setChosen] = useState<Plan | null>(null);
  return (
    <Section title={t('plans.title')} description={t('plans.description')}>
      <fieldset className="flex flex-wrap items-center gap-4">
        <legend className="sr-only">{t('plans.interval')}</legend>
        {BILLING_INTERVALS.map((each) => (
          <label key={each} className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="radio"
              name="billing-interval"
              className="size-4 accent-accent"
              value={each}
              checked={interval === each}
              onChange={() => {
                setInterval(each);
              }}
            />
            {t(`plans.intervals.${each}`)}
          </label>
        ))}
      </fieldset>
      <ul className="grid gap-4 md:grid-cols-3">
        {billing.plans.map((plan) => (
          <PlanCard
            key={plan.id}
            billing={billing}
            plan={plan}
            interval={interval}
            onChoose={() => {
              setChosen(plan);
            }}
          />
        ))}
      </ul>
      {chosen === null ? null : (
        <ConfirmPlan
          api={api}
          store={store}
          plan={chosen}
          interval={interval}
          onClose={() => {
            setChosen(null);
          }}
        />
      )}
    </Section>
  );
}

const DETAIL_FIELDS = ['legalName', 'email', 'taxId', 'address', 'countryCode'] as const;

const detailsOf = ({ address, countryCode, email, legalName, taxId }: Details) => ({
  legalName,
  email,
  taxId,
  address,
  countryCode,
});

function DetailsSection({ api, store }: OfStore): JSX.Element {
  const t = useTranslations('admin.billing');
  const tForm = useTranslations('admin.settings.form');
  const locale = useLocale();
  const query = billingDetailsQuery(api, store.id);
  const details = useQuery(query);
  const describeError = useDescribeError('admin.billing.details.errors');
  if (details.isPending) {
    return (
      <LoadingState label={tForm('loading')}>
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  if (details.isError) {
    return (
      <LoadFailed
        title={t('details.loadFailed')}
        retryLabel={tForm('retry')}
        error={details.error}
        retry={() => void details.refetch()}
      />
    );
  }
  return (
    <SettingsForm
      id="billing-details"
      store={store}
      permission="billing:manage"
      settings={details.data}
      queryKey={query.queryKey}
      valuesOf={detailsOf}
      save={(body, expectedVersion) =>
        api.updateBillingDetails({ params: { storeId: store.id }, body, expectedVersion })
      }
      fields={DETAIL_FIELDS}
      describeError={describeError}
    >
      <Section title={t('details.title')} description={t('details.description')}>
        <TextField name="legalName" label={t('details.legalName')} maxLength={200} />
        <TextField
          name="email"
          type="email"
          label={t('details.email')}
          description={t('details.emailHelp')}
        />
        <SelectField
          name="countryCode"
          label={t('details.country')}
          options={countryOptions(locale)}
        />
        <TextareaField name="address" label={t('details.address')} rows={3} maxLength={500} />
        <TextField name="taxId" label={t('details.taxId')} maxLength={100} />
      </Section>
    </SettingsForm>
  );
}

function InvoicesSection({ api, store }: OfStore): JSX.Element {
  const t = useTranslations('admin.billing');
  const tLists = useTranslations('admin.lists');
  const locale = useLocale();
  const amount = useAmount();
  const day = useDay();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const invoices = useInfiniteQuery({
    queryKey: ['stores', store.id, 'billing-invoices'] as const,
    queryFn: ({ pageParam, signal }) =>
      api.listBillingInvoices(
        { params: { storeId: store.id }, query: { cursor: pageParam, limit: 20 } },
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ page }) => page.nextCursor ?? undefined,
  });
  const download = useMutation({
    mutationFn: (invoiceId: string) =>
      api.getBillingInvoiceDocument({
        params: { storeId: store.id, invoiceId },
        query: { locale },
      }),
    meta: { failures: 'local' },
    onSuccess: ({ content, contentType, filename }) => {
      saveFile(filename, contentType, content);
    },
    onError: (error) => {
      toast({
        title: t('invoices.downloadFailed'),
        description: describeFailure(error),
        tone: 'danger',
      });
    },
  });
  const all = invoices.data?.pages.flatMap(({ data }) => data) ?? [];
  return (
    <Section title={t('invoices.title')} description={t('invoices.description')}>
      {invoices.isPending ? (
        <LoadingState label={t('invoices.loading')}>
          <Skeleton className="h-24 w-full" />
        </LoadingState>
      ) : invoices.isError ? (
        <LoadFailed
          title={tLists('loadFailed')}
          retryLabel={tLists('retry')}
          error={invoices.error}
          retry={() => void invoices.refetch()}
        />
      ) : all.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('invoices.none')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {all.map((invoice) => (
            <li key={invoice.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{invoice.number}</span>
                <span className="text-sm text-fg-muted">
                  {t('invoices.line', {
                    date: day(invoice.issuedAt),
                    plan: invoice.planName,
                    amount: amount(invoice.total, invoice.currency),
                  })}
                </span>
              </div>
              <Badge tone={INVOICE_TONES[invoice.status]}>
                {t(`invoices.statuses.${invoice.status}`)}
              </Badge>
              <Button
                variant="secondary"
                size="sm"
                disabled={download.isPending}
                aria-label={t('invoices.downloadNamed', { number: invoice.number })}
                onClick={() => {
                  download.mutate(invoice.id);
                }}
              >
                {t('invoices.download')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {invoices.hasNextPage ? (
        <Button
          variant="secondary"
          className="self-start"
          disabled={invoices.isFetchingNextPage}
          onClick={() => void invoices.fetchNextPage()}
        >
          {tLists('loadMore')}
        </Button>
      ) : null}
    </Section>
  );
}

/** Everything about paying, for those who may (`billing:manage`). */
export function BillingSections({
  api,
  store,
  paidInvoice,
  gaveUp,
  onReturnSeen,
}: OfStore & {
  /** The invoice whose bank page the browser comes back from. */
  readonly paidInvoice: string | undefined;
  /** The bank's address says that the merchant turned back there. */
  readonly gaveUp: boolean;
  readonly onReturnSeen: () => void;
}): JSX.Element {
  const t = useTranslations('admin.billing');
  const tForm = useTranslations('admin.settings.form');
  const billing = useQuery(billingQuery(api, store.id));
  if (billing.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  if (billing.isError) {
    return (
      <LoadFailed
        title={t('loadFailed')}
        retryLabel={tForm('retry')}
        error={billing.error}
        retry={() => void billing.refetch()}
      />
    );
  }
  const common = { api, store, billing: billing.data };
  return (
    <>
      {paidInvoice === undefined ? (
        <OpenInvoice {...common} />
      ) : gaveUp ? (
        <NotPaid {...common} onDone={onReturnSeen} />
      ) : (
        <ReturnedPayment {...common} invoiceId={paidInvoice} onDone={onReturnSeen} />
      )}
      <CurrentPlan {...common} />
      <PlansSection {...common} />
      <DetailsSection api={api} store={store} />
      <InvoicesSection api={api} store={store} />
    </>
  );
}
