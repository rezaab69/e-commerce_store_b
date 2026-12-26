import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { type AdminApi, draftOrderQuery, type MeStore } from '../../api.ts';
import { RouteError } from '../../components/route-states.tsx';
import { useStoreCurrency } from '../../stores/use-store-formatters.ts';
import type { Ids } from '../use-order-changed.ts';
import { DraftEditor } from './draft-editor.tsx';

/** The editor once the draft and the store's currency are known. */
export function DraftLoader({
  api,
  ids,
  store,
  draftOrderId,
}: {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  /** `null` for a new draft. */
  readonly draftOrderId: string | null;
}): JSX.Element {
  const t = useTranslations('admin.draftOrders');
  const locale = useLocale();
  const currency = useStoreCurrency();
  const draft = useQuery({
    ...draftOrderQuery(api, store.id, draftOrderId ?? ''),
    enabled: draftOrderId !== null,
  });
  if (draft.isError) return <RouteError error={draft.error} reset={() => void draft.refetch()} />;
  if (currency === null || (draftOrderId !== null && draft.data === undefined)) {
    return (
      <LoadingState label={t('loadingOne')}>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  return (
    <DraftEditor
      key={draftOrderId ?? 'new'}
      api={api}
      ids={ids}
      store={store}
      draft={draft.data ?? null}
      conventions={{ currency, locale }}
    />
  );
}
