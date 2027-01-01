import { Button, PageHeader, useToast } from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { problemCodeOf, useDescribeFailure } from '../../../../../errors.ts';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { type CatalogTheme, ThemeCards } from '../../../../../themes/theme-cards.tsx';
import { useCurrentStore } from '../route.tsx';

/** Online store → Themes → Theme catalog (THM-001, THM-009; P5.8.4). */
export const Route = createFileRoute('/_app/stores/$storeId/online-store/theme-catalog')({
  component: CatalogRoute,
});

function CatalogRoute(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="themes:read">
      <Catalog />
    </RequirePermission>
  );
}

function Catalog(): JSX.Element {
  const t = useTranslations('admin.themes');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const editable = can(store, 'themes:write');
  const add = useMutation({
    mutationFn: ({ id }: CatalogTheme) =>
      api.installTheme({ params: { storeId: store.id }, body: { themeId: id } }),
    meta: { failures: 'local' },
    onSuccess: async ({ name }) => {
      toast({ title: t('added', { name }), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'themes'] });
      await navigate({ to: '/stores/$storeId/online-store/themes', params: { storeId: store.id } });
    },
    onError: (error) => {
      const full = problemCodeOf(error) === 'plan_limit_exceeded';
      toast({
        title: t('addFailed'),
        description: full ? t('tooManyThemes') : describeFailure(error),
        tone: 'danger',
      });
    },
  });
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader
        title={t('catalog.title')}
        description={t('addThemeDescription')}
        back={
          <Link
            to="/stores/$storeId/online-store/themes"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('title')}
          </Link>
        }
      />
      <ThemeCards
        api={api}
        storeId={store.id}
        action={(theme) =>
          editable ? (
            <Button
              disabled={add.isPending}
              onClick={() => {
                add.mutate(theme);
              }}
            >
              {t('add', { name: theme.name })}
            </Button>
          ) : null
        }
      />
    </div>
  );
}
