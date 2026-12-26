import { ApiError } from '@sb/api-client';
import {
  Badge,
  type BadgeTone,
  Banner,
  Button,
  ConfirmDialog,
  Input,
  Label,
  LoadingState,
  PageHeader,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { CopyIcon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type Domain, domainsQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { messageKeyOf, useDescribeFailure } from '../../../../../errors.ts';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { PlanLink } from '../../../../../plan/usage.tsx';
import { useCurrentStore } from '../route.tsx';

/** Online store → Domains (DOM-002 to DOM-004; P5.7.6; journey J8). */
/** The same in every language. */
const EXAMPLE_HOSTNAME = 'www.brand.com';

export const Route = createFileRoute('/_app/stores/$storeId/online-store/domains')({
  component: DomainsPage,
});

function DomainsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="domains:manage">
      <Domains />
    </RequirePermission>
  );
}

function Domains(): JSX.Element {
  const t = useTranslations('admin.domains');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const domains = useQuery(domainsQuery(api, store.id));
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <PageHeader title={t('title')} description={t('description')} />
      {store.entitlements['domains.custom'] ? (
        <AddDomain />
      ) : (
        <Banner
          title={t('notInPlanTitle')}
          description={t('notInPlanDescription')}
          action={<PlanLink store={store} />}
        />
      )}
      {domains.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-24 w-full" />
        </LoadingState>
      ) : domains.isError ? (
        <ListFailed error={domains.error} retry={() => void domains.refetch()} />
      ) : (
        <ul className="flex flex-col gap-4" aria-label={t('title')}>
          {domains.data.data.map((domain) => (
            <DomainCard key={domain.id} domain={domain} />
          ))}
        </ul>
      )}
    </div>
  );
}

function useDomainsChanged(): () => Promise<void> {
  const store = useCurrentStore();
  const queryClient = useQueryClient();
  // The store's address is its primary domain: what shows it is read again too.
  return () => queryClient.invalidateQueries({ queryKey: ['stores', store.id] });
}

function AddDomain(): JSX.Element {
  const t = useTranslations('admin.domains');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const id = useId();
  const describeFailure = useDescribeFailure();
  const changed = useDomainsChanged();
  const [hostname, setHostname] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () =>
      api.createDomain({ params: { storeId: store.id }, body: { hostname: hostname.trim() } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setHostname('');
      await changed();
    },
    onError: (error) => {
      const code =
        error instanceof ApiError
          ? error.problem?.errors.find(({ path }) => path === 'hostname')?.code
          : undefined;
      switch (code) {
        case 'invalid_hostname':
        case 'hostname_not_allowed':
        case 'taken':
        case 'exists':
          setProblem(t(`refusals.${messageKeyOf(code)}`));
          return;
        case undefined:
        default:
          setProblem(describeFailure(error));
      }
    },
  });
  return (
    <Section title={t('addTitle')} description={t('addDescription')}>
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (hostname.trim() === '') setProblem(t('refusals.invalidHostname'));
          else add.mutate();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={id}>{t('hostname')}</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={id}
              dir="ltr"
              inputMode="url"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className="min-w-48 flex-1"
              placeholder={EXAMPLE_HOSTNAME}
              value={hostname}
              aria-invalid={problem === null ? undefined : true}
              aria-describedby={`${id}-note`}
              onChange={(event) => {
                setHostname(event.target.value);
                setProblem(null);
              }}
            />
            <Button type="submit" disabled={add.isPending}>
              {t('add')}
            </Button>
          </div>
          <p
            id={`${id}-note`}
            aria-live="polite"
            className={problem === null ? 'text-sm text-fg-muted' : 'text-sm text-danger'}
          >
            {problem ?? t('hostnameHelp')}
          </p>
        </div>
      </form>
    </Section>
  );
}

type Condition = 'primary' | 'ready' | 'attention' | 'waiting' | 'stopped';

const TONES: Readonly<Record<Condition, BadgeTone>> = {
  primary: 'success',
  ready: 'success',
  attention: 'warning',
  waiting: 'accent',
  stopped: 'danger',
};

function conditionOf({ status, problem, certificate, isPrimary }: Domain): Condition {
  if (status === 'failed') return 'stopped';
  if (status === 'pending') return 'waiting';
  if (problem !== null) return 'attention';
  if (certificate !== 'active') return 'waiting';
  return isPrimary ? 'primary' : 'ready';
}

function DomainCard({ domain }: { readonly domain: Domain }): JSX.Element {
  const t = useTranslations('admin.domains');
  const tDialog = useTranslations('ui.dialog');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const changed = useDomainsChanged();
  const [removing, setRemoving] = useState(false);
  const params = { storeId: store.id, domainId: domain.id };
  const condition = conditionOf(domain);
  const heading = `domain-${domain.id}`;

  const act = useMutation({
    mutationFn: async (action: 'primary' | 'check' | 'remove') => {
      if (action === 'primary') await api.makeDomainPrimary({ params });
      else if (action === 'check') await api.verifyDomain({ params });
      else await api.deleteDomain({ params });
    },
    meta: { failures: 'local' },
    onSuccess: async (_result, action) => {
      setRemoving(false);
      const { hostname } = domain;
      toast({ title: t(`done.${action}`, { hostname }), tone: 'success' });
      await changed();
    },
    onError: (error) => {
      setRemoving(false);
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  return (
    <li className="rounded-lg border border-border bg-surface-raised p-4">
      <article aria-labelledby={heading} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={heading} dir="ltr" className="text-lg font-semibold break-all">
            {domain.hostname}
          </h2>
          <Badge tone={TONES[condition]}>{t(`conditions.${condition}`)}</Badge>
          {domain.kind === 'platform' ? <Badge>{t('free')}</Badge> : null}
        </div>
        {domain.isPrimary ? <p className="text-sm text-fg-muted">{t('primaryNote')}</p> : null}
        {domain.problem === null ? null : (
          <Banner
            tone={condition === 'waiting' ? 'info' : 'warning'}
            title={t(`problems.${messageKeyOf(domain.problem)}.title`)}
            description={t(`problems.${messageKeyOf(domain.problem)}.description`)}
          />
        )}
        {domain.kind === 'custom' && (domain.problem !== null || domain.status !== 'verified') ? (
          <DnsRecords domain={domain} />
        ) : null}
        <div className="flex flex-wrap gap-2">
          {condition === 'ready' ? (
            <Button
              disabled={act.isPending}
              onClick={() => {
                act.mutate('primary');
              }}
            >
              {t('makePrimary')}
            </Button>
          ) : null}
          {domain.kind === 'custom' && domain.problem !== null ? (
            <Button
              variant="secondary"
              disabled={act.isPending}
              onClick={() => {
                act.mutate('check');
              }}
            >
              {t('check')}
            </Button>
          ) : null}
          {domain.kind === 'custom' ? (
            <Button
              variant="ghost"
              aria-label={t('removeOf', { hostname: domain.hostname })}
              onClick={() => {
                setRemoving(true);
              }}
            >
              {t('remove')}
            </Button>
          ) : null}
        </div>
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title={t('removeTitle', { hostname: domain.hostname })}
          description={t(domain.isPrimary ? 'removePrimaryDescription' : 'removeDescription')}
          confirmLabel={t('removeConfirm')}
          cancelLabel={t('cancel')}
          closeLabel={tDialog('close')}
          tone="danger"
          pending={act.isPending}
          onConfirm={() => {
            act.mutate('remove');
          }}
        />
      </article>
    </li>
  );
}

function DnsRecords({ domain }: { readonly domain: Domain }): JSX.Element {
  const t = useTranslations('admin.domains.records');
  const ownership = domain.records.filter(({ purpose }) => purpose === 'ownership');
  const names = domain.records.filter(({ type }) => type === 'CNAME');
  const addresses = domain.records.filter(({ type }) => type === 'A' || type === 'AAAA');
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>{t('introduction')}</p>
      <ol className="flex list-decimal flex-col gap-3 ps-5">
        <li className="flex flex-col gap-2">
          <p>{t('ownership')}</p>
          <Records records={ownership} />
        </li>
        <li className="flex flex-col gap-2">
          <p>{t('routing')}</p>
          <Records records={names} />
          {addresses.length === 0 ? null : (
            <>
              <p>{t('routingApex')}</p>
              <Records records={addresses} />
            </>
          )}
        </li>
      </ol>
      <p className="text-fg-muted">{t('patience')}</p>
    </div>
  );
}

function Records({ records }: { readonly records: Domain['records'] }): JSX.Element {
  const t = useTranslations('admin.domains.records');
  return (
    <ul className="flex flex-col gap-2">
      {records.map(({ type, name, value }) => (
        <li key={`${type}-${value}`} className="rounded-md border border-border p-3">
          <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1">
            <dt className="text-fg-muted">{t('type')}</dt>
            <dd className="col-span-2">{type}</dd>
            <dt className="text-fg-muted">{t('name')}</dt>
            <dd dir="ltr" className="font-mono break-all">
              {name}
            </dd>
            <dd>
              <Copy text={name} label={t('copyName', { type })} />
            </dd>
            <dt className="text-fg-muted">{t('value')}</dt>
            <dd dir="ltr" className="font-mono break-all">
              {value}
            </dd>
            <dd>
              <Copy text={value} label={t('copyValue', { type })} />
            </dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

function Copy({ text, label }: { readonly text: string; readonly label: string }): JSX.Element {
  const t = useTranslations('admin.domains.records');
  const toast = useToast();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => {
            toast({ title: t('copied'), tone: 'success' });
          },
          () => {
            toast({ title: t('notCopied'), tone: 'danger' });
          },
        );
      }}
    >
      <CopyIcon aria-hidden />
    </Button>
  );
}
