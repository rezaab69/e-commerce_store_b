import { LoadingState, Skeleton } from '@sb/ui';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { DiscountEditor } from '../../../../../discounts/discount-editor.tsx';
import { useDiscountConventions } from '../../../../../discounts/use-discount-conventions.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** A new discount (DSC-001; P4.5.5). */
export const Route = createFileRoute('/_app/stores/$storeId/discounts/new')({
  component: NewDiscountPage,
});

function NewDiscountPage(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const t = useTranslations('admin.discounts.editor');
  const conventions = useDiscountConventions();
  return (
    <RequirePermission store={store} permission="discounts:write">
      {conventions === null ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-64 w-full" />
        </LoadingState>
      ) : (
        <DiscountEditor api={api} store={store} discount={null} conventions={conventions} />
      )}
    </RequirePermission>
  );
}
