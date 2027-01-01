import { Badge, Banner, Button, LoadingState, PageHeader, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { marketplaceAppQuery } from '../../../../../api.ts';
import { ExtensionList } from '../../../../../apps/app-extensions.tsx';
import { PermissionList } from '../../../../../api-tokens/permission-picker.tsx';
import { leaveFor } from '../../../../../components/leave.ts';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { useCurrentStore } from '../route.tsx';

/** An app of the marketplace (P8.5.1). Its installation begins on the app's own site. */
export const Route = createFileRoute('/_app/stores/$storeId/marketplace/$appId')({
  component: MarketplaceAppPage,
});

const LINK = 'underline underline-offset-2';

function MarketplaceAppPage(): JSX.Element {
  const t = useTranslations('admin.marketplace');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { appId } = Route.useParams();
  const query = useQuery(marketplaceAppQuery(api, store.id, appId));
  if (query.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  if (query.isError) return <ListFailed error={query.error} retry={() => void query.refetch()} />;
  const app = query.data;
  const outside = [
    { label: t('website'), href: app.websiteUrl },
    { label: t('privacy'), href: app.privacyUrl },
    { label: t('support'), href: `mailto:${app.supportEmail}` },
  ];
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <PageHeader
        title={app.name}
        description={t('by', { developer: app.developer })}
        back={
          <Link
            to="/stores/$storeId/marketplace"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('title')}
          </Link>
        }
        actions={
          app.isInstalled ? (
            <Badge tone="success">{t('installed')}</Badge>
          ) : can(store, 'apps:manage') ? (
            <Button
              onClick={() => {
                leaveFor(app.installUrl);
              }}
            >
              {t('install')}
            </Button>
          ) : null
        }
      />
      {app.isInstalled ? null : can(store, 'apps:manage') ? (
        <p className="text-sm text-fg-muted">
          {t('installHelp', { host: new URL(app.installUrl).host })}
        </p>
      ) : (
        <Banner title={t('cannotInstallTitle')} description={t('cannotInstall')} />
      )}
      <div className="flex flex-col gap-3">
        <p dir="auto" className="text-lg break-words">
          {app.tagline}
        </p>
        {/* The partner's own words, as text. */}
        <p dir="auto" className="whitespace-pre-line wrap-anywhere">
          {app.description}
        </p>
      </div>
      <section aria-labelledby="app-permissions" className="flex flex-col gap-2">
        <h2 id="app-permissions" className="text-base font-semibold">
          {t('permissions')}
        </h2>
        <PermissionList permissions={app.permissions} />
      </section>
      <ExtensionList extensions={app.extensions} />
      <ul className="flex flex-wrap gap-4 text-sm">
        {outside.map(({ href, label }) =>
          href === null ? null : (
            <li key={label}>
              <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
                {label}
              </a>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}
