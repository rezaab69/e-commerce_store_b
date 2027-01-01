import { Badge, Banner, Button, EmptyState, LoadingState, Skeleton, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { BlocksIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import {
  type AdminApi,
  type AppInstallation,
  appInstallationsQuery,
  meQuery,
} from '../../../../../api.ts';
import { ExtensionSwitches } from '../../../../../apps/app-extensions.tsx';
import { PermissionList } from '../../../../../api-tokens/permission-picker.tsx';
import { useDescribeFailure } from '../../../../../errors.ts';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { PlanLink } from '../../../../../plan/usage.tsx';
import {
  DeleteDialog,
  type Deletion,
  SettingsHeader,
} from '../../../../../settings/settings-page.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** Settings → Apps (API-006; P8-WP3): what is installed here, and what it may do. */
export const Route = createFileRoute('/_app/stores/$storeId/settings/apps')({
  component: AppsPage,
});

const LINK = 'text-sm font-semibold underline underline-offset-2';

function AppsPage(): JSX.Element {
  const t = useTranslations('admin.apps');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const query = appInstallationsQuery(api, store.id);
  const apps = useQuery(query);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const uninstall = useMutation({
    mutationFn: (one: Deletion) => one.run(),
    meta: { failures: 'local' },
    onSuccess: () => {
      toast({ title: t('uninstalled'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('uninstallFailed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: async () => {
      setDeletion(null);
      await queryClient.invalidateQueries({ queryKey: query.queryKey });
    },
  });
  const develops = me.organizations.some(
    ({ id, role }) => id === store.organizationId && role !== 'member',
  );
  const hasCustom = apps.data?.data.some(({ kind }) => kind === 'custom') === true;
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
      <SettingsHeader
        storeId={store.id}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <Link to="/stores/$storeId/marketplace" params={{ storeId: store.id }} className={LINK}>
              {t('marketplace')}
            </Link>
            {develops ? (
              <Link
                to="/organizations/$organizationId/apps"
                params={{ organizationId: store.organizationId }}
                className={LINK}
              >
                {t('develop')}
              </Link>
            ) : null}
          </>
        }
      />
      {hasCustom && !store.entitlements['api.access'] ? (
        <Banner
          title={t('notInPlanTitle')}
          description={t('notInPlanDescription')}
          action={<PlanLink store={store} />}
        />
      ) : null}
      {apps.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-32 w-full" />
        </LoadingState>
      ) : apps.isError ? (
        <ListFailed error={apps.error} retry={() => void apps.refetch()} />
      ) : apps.data.data.length === 0 ? (
        <EmptyState
          icon={<BlocksIcon />}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
        />
      ) : (
        <ul aria-label={t('title')} className="flex flex-col gap-3">
          {apps.data.data.map((app) => (
            <InstalledApp
              key={app.id}
              api={api}
              app={app}
              storeId={store.id}
              onUninstall={
                can(store, 'apps:manage')
                  ? () => {
                      setDeletion({
                        title: t('uninstallTitle', { name: app.name }),
                        description: t('uninstallDescription'),
                        run: () =>
                          api.uninstallApp({
                            params: { storeId: store.id, appInstallationId: app.id },
                          }),
                      });
                    }
                  : null
              }
            />
          ))}
        </ul>
      )}
      <DeleteDialog
        deletion={deletion}
        pending={uninstall.isPending}
        confirmLabel={t('uninstall')}
        cancelLabel={t('cancel')}
        onConfirm={(one) => {
          uninstall.mutate(one);
        }}
        onClose={() => {
          setDeletion(null);
        }}
      />
    </div>
  );
}

function InstalledApp({
  api,
  app,
  storeId,
  onUninstall,
}: {
  readonly api: AdminApi;
  readonly app: AppInstallation;
  readonly storeId: string;
  readonly onUninstall: (() => void) | null;
}): JSX.Element {
  const t = useTranslations('admin.apps');
  const format = useStoreFormatters();
  const when = (value: string) => format.dateTime(new Date(value), 'short');
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised shadow-sm p-4">
      <div className="flex flex-col gap-1 text-sm">
        <h2 className="font-medium break-words">
          {app.name}
          {app.kind === 'custom' ? <Badge className="ms-2">{t('custom')}</Badge> : null}
        </h2>
        <span className="text-fg-muted">{t('by', { developer: app.developer })}</span>
        <span className="text-fg-muted">{t('installedAt', { when: when(app.installedAt) })}</span>
        {app.lastUsedAt === null ? null : (
          <span className="text-fg-muted">{t('lastUsed', { when: when(app.lastUsedAt) })}</span>
        )}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer">
          {t('mayDo', { count: app.permissions.length })}
        </summary>
        <div className="mt-2">
          <PermissionList permissions={app.permissions} />
        </div>
      </details>
      <ExtensionSwitches api={api} storeId={storeId} app={app} canManage={onUninstall !== null} />
      {app.isEmbedded && !app.canOpen ? (
        <p className="text-sm text-fg-muted">{t('cannotOpen')}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {app.canOpen ? (
          <Link
            to="/stores/$storeId/apps/$appInstallationId"
            params={{ storeId, appInstallationId: app.id }}
            className={LINK}
            aria-label={t('openNamed', { name: app.name })}
          >
            {t('open')}
          </Link>
        ) : null}
        {onUninstall === null ? null : (
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('uninstallNamed', { name: app.name })}
            onClick={onUninstall}
          >
            {t('uninstall')}
          </Button>
        )}
      </div>
    </li>
  );
}
