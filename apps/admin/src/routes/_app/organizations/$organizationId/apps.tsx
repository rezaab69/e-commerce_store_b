import { APPS_MAX } from '@sb/contracts';
import { Banner, Button, EmptyState, LoadingState, PageHeader, Skeleton, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { BlocksIcon } from 'lucide-react';
import { type JSX, type ReactNode, useState } from 'react';
import { useTranslations } from 'use-intl';

import {
  type MeStore,
  meQuery,
  type OwnApp,
  appSubmissionsQuery,
  ownAppsQuery,
  partnerQuery,
} from '../../../../api.ts';
import { type MadeToken, SecretDialog } from '../../../../api-tokens/token-dialogs.tsx';
import { AppDialog } from '../../../../apps/app-dialog.tsx';
import { PartnerSection } from '../../../../apps/partner-section.tsx';
import { AppListing } from '../../../../apps/app-listing.tsx';
import { ThemeSubmissions } from '../../../../apps/theme-submissions.tsx';
import { useDescribeFailure } from '../../../../errors.ts';
import { ListFailed } from '../../../../lists/list-failed.tsx';
import { DeleteDialog, type Deletion } from '../../../../settings/settings-page.tsx';
import { AppShell } from '../../../../shell/app-shell.tsx';

/** The apps an organization makes, and its partner profile (P8-WP3; ADR-027). */
export const Route = createFileRoute('/_app/organizations/$organizationId/apps')({
  component: DevelopPage,
});

function DevelopPage(): JSX.Element {
  const { api } = Route.useRouteContext();
  const { organizationId } = Route.useParams();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const t = useTranslations('admin.apps');
  const manages = me.organizations.some(
    ({ id, role }) => id === organizationId && role !== 'member',
  );
  return (
    <AppShell api={api} me={me} store={null}>
      <div className="flex w-full max-w-3xl flex-col gap-6 self-center">
        {manages ? (
          <Develop
            organizationId={organizationId}
            stores={me.stores.filter((store) => store.organizationId === organizationId)}
          />
        ) : (
          <Banner tone="warning" title={t('notManagerTitle')} description={t('notManager')} />
        )}
      </div>
    </AppShell>
  );
}

type Asked =
  | { readonly dialog: 'create' }
  | { readonly dialog: 'edit'; readonly app: OwnApp }
  | { readonly dialog: 'secret'; readonly made: MadeToken };

function Develop({
  organizationId,
  stores,
}: {
  readonly organizationId: string;
  readonly stores: readonly MeStore[];
}): JSX.Element {
  const t = useTranslations('admin.apps');
  const { api } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const query = ownAppsQuery(api, organizationId);
  const apps = useQuery(query);
  const partner = useQuery(partnerQuery(api, organizationId));
  const submissions = useQuery(appSubmissionsQuery(api, organizationId));
  const [asked, setAsked] = useState<Asked | null>(null);
  const [question, setQuestion] = useState<
    (Deletion & { readonly kind: 'delete' | 'rotate' }) | null
  >(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: query.queryKey });
  const close = () => {
    setAsked(null);
  };
  const act = useMutation({
    mutationFn: (one: Deletion) => one.run(),
    meta: { failures: 'local' },
    onError: (error) => {
      toast({ title: t('changeFailed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: async () => {
      setQuestion(null);
      await refresh();
    },
  });
  if (apps.isPending || partner.isPending || submissions.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-48 w-full" />
      </LoadingState>
    );
  }
  if (apps.isError || partner.isError || submissions.isError) {
    return (
      <ListFailed
        error={apps.error ?? partner.error ?? submissions.error}
        retry={() => {
          void apps.refetch();
          void partner.refetch();
          void submissions.refetch();
        }}
      />
    );
  }
  const params = (app: OwnApp) => ({ orgId: organizationId, appId: app.id });
  const isPartner = partner.data !== null;
  const own = apps.data.data;
  return (
    <>
      <PageHeader
        title={t('developTitle')}
        description={t('developDescription')}
        actions={
          <Button
            disabled={own.length >= APPS_MAX || (!isPartner && stores.length === 0)}
            onClick={() => {
              setAsked({ dialog: 'create' });
            }}
          >
            {t('create')}
          </Button>
        }
      />
      {own.length === 0 ? (
        <EmptyState
          icon={<BlocksIcon />}
          title={t('noneMadeTitle')}
          description={t('noneMadeDescription')}
        />
      ) : (
        <ul aria-label={t('developTitle')} className="flex flex-col gap-3">
          {own.map((app) => (
            <OwnAppCard
              key={app.id}
              app={app}
              storeName={stores.find(({ id }) => id === app.storeId)?.name ?? null}
              listing={
                app.kind === 'partner' ? (
                  <AppListing
                    api={api}
                    organizationId={organizationId}
                    app={app}
                    submissions={submissions.data.data}
                  />
                ) : null
              }
              onEdit={() => {
                setAsked({ dialog: 'edit', app });
              }}
              onRotate={() => {
                setQuestion({
                  kind: 'rotate',
                  title: t('rotateTitle', { name: app.name }),
                  description: t('rotateDescription'),
                  run: async () => {
                    const made = await api.rotateAppSecret({
                      params: params(app),
                      body: { overlapHours: 24 },
                    });
                    const { name } = made.app;
                    setAsked({ dialog: 'secret', made: { name, secret: made.clientSecret } });
                  },
                });
              }}
              onDelete={() => {
                setQuestion({
                  kind: 'delete',
                  title: t('deleteTitle', { name: app.name }),
                  description: t('deleteDescription'),
                  run: () => api.deleteApp({ params: params(app) }),
                });
              }}
            />
          ))}
        </ul>
      )}
      <PartnerSection
        api={api}
        organizationId={organizationId}
        partner={partner.data}
        stores={stores.filter(({ isDevelopment, status }) => isDevelopment && status !== 'closed')}
      />
      {isPartner ? <ThemeSubmissions api={api} organizationId={organizationId} /> : null}
      {asked?.dialog === 'create' || asked?.dialog === 'edit' ? (
        <AppDialog
          api={api}
          organizationId={organizationId}
          stores={stores}
          isPartner={isPartner}
          app={asked.dialog === 'edit' ? asked.app : null}
          onSaved={(made) => {
            if (made === null) toast({ title: t('saved'), tone: 'success' });
            setAsked(made === null ? null : { dialog: 'secret', made });
            void refresh();
          }}
          onClose={close}
        />
      ) : null}
      {asked?.dialog === 'secret' ? (
        <SecretDialog made={asked.made} description={t('secretDescription')} onClose={close} />
      ) : null}
      <DeleteDialog
        deletion={question}
        pending={act.isPending}
        confirmLabel={t(question?.kind === 'rotate' ? 'rotate' : 'delete')}
        cancelLabel={t('cancel')}
        onConfirm={(one) => {
          act.mutate(one);
        }}
        onClose={() => {
          setQuestion(null);
        }}
      />
    </>
  );
}

function OwnAppCard({
  app,
  storeName,
  listing,
  onEdit,
  onRotate,
  onDelete,
}: {
  readonly app: OwnApp;
  readonly storeName: string | null;
  readonly listing: ReactNode;
  readonly onEdit: () => void;
  readonly onRotate: () => void;
  readonly onDelete: () => void;
}): JSX.Element {
  const t = useTranslations('admin.apps');
  const { name } = app;
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised shadow-sm p-4">
      <div className="flex flex-col gap-1 text-sm">
        <h2 className="font-medium break-words">{name}</h2>
        <span className="text-fg-muted">
          {app.kind === 'partner'
            ? t('forMany')
            : storeName === null
              ? t('forOne')
              : t('forNamed', { store: storeName })}
        </span>
        <span className="text-fg-muted">
          {t('clientId')} <bdi className="font-mono text-xs break-all select-all">{app.id}</bdi>
        </span>
        <span className="text-fg-muted">{t('mayAsk', { count: app.permissions.length })}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          aria-label={t('editNamed', { name })}
          onClick={onEdit}
        >
          {t('edit')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          aria-label={t('rotateNamed', { name })}
          onClick={onRotate}
        >
          {t('rotate')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('deleteNamed', { name })}
          onClick={onDelete}
        >
          {t('delete')}
        </Button>
      </div>
      {listing}
    </li>
  );
}
