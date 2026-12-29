import { LoadingState, PageHeader, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import { AppFrame } from '../../../../../apps/app-frame.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { useCurrentStore } from '../route.tsx';

/** The page of an installed app, in a frame (P8.3.3). */
export const Route = createFileRoute('/_app/stores/$storeId/apps/$appInstallationId')({
  component: AppPage,
});

function AppPage(): JSX.Element {
  const { appInstallationId } = Route.useParams();
  // Another app starts anew, with a title of its own.
  return <OpenApp key={appInstallationId} installationId={appInstallationId} />;
}

function OpenApp({ installationId }: { readonly installationId: string }): JSX.Element {
  const t = useTranslations('admin.apps');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const [title, setTitle] = useState<string | null>(null);
  // Asked for once: the page then asks for its own tokens.
  const page = useQuery({
    queryKey: ['stores', store.id, 'app-page', installationId],
    queryFn: () =>
      api.createAppSessionToken({
        params: { storeId: store.id, appInstallationId: installationId },
      }),
    staleTime: Infinity,
    gcTime: 0,
  });
  if (page.isPending) {
    return (
      <LoadingState label={t('opening')}>
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  if (page.isError) return <ListFailed error={page.error} retry={() => void page.refetch()} />;
  const { embedUrl, name } = page.data;
  return (
    <div className="flex flex-1 flex-col gap-4">
      <PageHeader
        title={title === null || title.trim() === '' ? name : title}
        description={t('pageOf', { name, host: new URL(embedUrl).host })}
      />
      <AppFrame
        api={api}
        storeId={store.id}
        installationId={installationId}
        name={name}
        embedUrl={embedUrl}
        onTitle={setTitle}
      />
    </div>
  );
}
