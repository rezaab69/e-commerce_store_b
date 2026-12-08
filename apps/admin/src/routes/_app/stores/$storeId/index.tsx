import { Badge, type BadgeTone, Button, EmptyState, PageHeader, Skeleton } from '@sb/ui';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { SettingsIcon, UsersIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { meQuery, type MeStore, storeQuery } from '../../../../api.ts';
import { can } from '../../../../shell/navigation.ts';
import { useCurrentStore } from './route.tsx';

/** Home (UX §3): the store at a glance and the next steps; the setup guide joins in P5. */
export const Route = createFileRoute('/_app/stores/$storeId/')({ component: HomePage });

const STATUS_TONES: Readonly<Record<MeStore['status'], BadgeTone>> = {
  trial: 'accent',
  active: 'success',
  past_due: 'warning',
  suspended: 'danger',
  closed: 'neutral',
};

const STATUS_KEYS = {
  trial: 'trial',
  active: 'active',
  past_due: 'pastDue',
  suspended: 'suspended',
  closed: 'closed',
} as const satisfies Readonly<Record<MeStore['status'], string>>;

function HomePage(): JSX.Element {
  const t = useTranslations('admin.home');
  const { api } = Route.useRouteContext();
  const store = useCurrentStore();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const details = useQuery(storeQuery(api, store.id));
  // Each step is a change to make, so it needs the permission to make it, not only to look.
  const steps = [
    can(store, 'settings:write') ? (
      <NextStep
        key="general"
        icon={<SettingsIcon aria-hidden />}
        title={t('stepGeneralTitle')}
        description={t('stepGeneralDescription')}
        link={
          <Link to="/stores/$storeId/settings/general" params={{ storeId: store.id }}>
            {t('stepGeneralAction')}
          </Link>
        }
      />
    ) : null,
    can(store, 'staff:manage') ? (
      <NextStep
        key="staff"
        icon={<UsersIcon aria-hidden />}
        title={t('stepStaffTitle')}
        description={t('stepStaffDescription')}
        link={
          <Link to="/stores/$storeId/settings/staff" params={{ storeId: store.id }}>
            {t('stepStaffAction')}
          </Link>
        }
      />
    ) : null,
  ].filter((step) => step !== null);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('title')} description={t('welcome', { name: me.user.name })} />
      <section
        aria-labelledby="home-store"
        aria-busy={details.isPending}
        className="flex max-w-2xl flex-col gap-2 rounded-lg border border-border bg-surface-raised p-4"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="home-store" className="text-lg font-semibold">
            {store.name}
          </h2>
          <Badge tone={STATUS_TONES[store.status]}>
            {t(`status.${STATUS_KEYS[store.status]}`)}
          </Badge>
        </div>
        {details.data === undefined ? (
          <Skeleton className="h-5 w-64" />
        ) : (
          <p className="flex flex-wrap items-center gap-1 text-sm text-fg-muted">
            {t('address')}
            <span className="font-medium text-fg">{details.data.primaryDomain}</span>
          </p>
        )}
        {store.status === 'trial' ? <p className="text-sm">{t('trialNote')}</p> : null}
      </section>
      <section aria-labelledby="home-next" className="flex max-w-2xl flex-col gap-3">
        <h2 id="home-next" className="text-lg font-semibold">
          {t('nextStepsTitle')}
        </h2>
        {steps.length === 0 ? (
          <EmptyState title={t('nothingYetTitle')} description={t('nothingYetDescription')} />
        ) : (
          <ul className="flex flex-col gap-3">{steps}</ul>
        )}
      </section>
    </div>
  );
}

function NextStep({
  icon,
  title,
  description,
  link,
}: {
  readonly icon: JSX.Element;
  readonly title: string;
  readonly description: string;
  readonly link: JSX.Element;
}): JSX.Element {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-raised p-4">
      <span className="text-fg-muted [&_svg]:size-5">{icon}</span>
      {/* The text keeps a readable width; on a narrow screen the action wraps below it. */}
      <div className="flex min-w-48 flex-1 flex-col gap-0.5">
        <p className="font-medium">{title}</p>
        <p className="text-sm text-fg-muted">{description}</p>
      </div>
      <Button asChild variant="secondary">
        {link}
      </Button>
    </li>
  );
}
