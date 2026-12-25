import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { segmentQuery } from '../../../../../api.ts';
import { RouteError } from '../../../../../components/route-states.tsx';
import { SegmentEditor } from '../../../../../segments/segment-editor.tsx';
import { useMoneyConventions } from '../../../../../stores/use-store-formatters.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** A customer segment (CUS-004; P6.1.2). */
export const Route = createFileRoute('/_app/stores/$storeId/segments/$segmentId')({
  component: SegmentPage,
});

function SegmentPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="customers:read">
      <SegmentLoader />
    </RequirePermission>
  );
}

function SegmentLoader(): JSX.Element {
  const t = useTranslations('admin.segments.editor');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { segmentId } = Route.useParams();
  const segment = useQuery(segmentQuery(api, store.id, segmentId));
  const conventions = useMoneyConventions();
  if (segment.isError) {
    return <RouteError error={segment.error} reset={() => void segment.refetch()} />;
  }
  if (segment.isPending || conventions === null) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  return (
    <SegmentEditor
      key={segment.data.id}
      api={api}
      store={store}
      segment={segment.data}
      conventions={conventions}
    />
  );
}
