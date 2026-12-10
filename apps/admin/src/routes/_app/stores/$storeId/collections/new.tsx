import { LoadingState, Skeleton } from '@sb/ui';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { CollectionEditor } from '../../../../../catalog/collection-editor.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreCurrency } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** A new collection (CAT-004). */
export const Route = createFileRoute('/_app/stores/$storeId/collections/new')({
  component: NewCollectionPage,
});

function NewCollectionPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="collections:write">
      <NewCollection />
    </RequirePermission>
  );
}

function NewCollection(): JSX.Element {
  const t = useTranslations('admin.collections.editor');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const locale = useLocale();
  const currency = useStoreCurrency();
  if (currency === null) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  return (
    <CollectionEditor
      api={api}
      store={store}
      collection={null}
      products={null}
      conventions={{ locale, currency }}
    />
  );
}
