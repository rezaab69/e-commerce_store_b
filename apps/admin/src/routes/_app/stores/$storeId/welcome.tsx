import { Button, Checkbox, Label, PageHeader, useToast } from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { CheckIcon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { useDescribeFailure } from '../../../../errors.ts';
import { RequirePermission } from '../../../../shell/require-permission.tsx';
import { type CatalogTheme, ThemeCards } from '../../../../themes/theme-cards.tsx';
import { useCurrentStore } from './route.tsx';

/** The theme every store is provisioned with (P3-WP2). */
const PROVISIONED_THEME = 'base';

/** After a store is created (P5.9.2, J1): its first theme, and something to see in it. */
export const Route = createFileRoute('/_app/stores/$storeId/welcome')({ component: WelcomeRoute });

function WelcomeRoute(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="themes:publish">
      <Welcome />
    </RequirePermission>
  );
}

function Welcome(): JSX.Element {
  const t = useTranslations('admin.welcome');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const id = useId();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [chosen, setChosen] = useState<CatalogTheme | null>(null);
  const [withSamples, setWithSamples] = useState(true);
  const params = { storeId: store.id };
  const start = useMutation({
    mutationFn: async () => {
      // The store has the usual theme already.
      if (chosen !== null && chosen.slug !== PROVISIONED_THEME) {
        const { id: themeId } = await api.installTheme({ params, body: { themeId: chosen.id } });
        await api.publishTheme({ params: { ...params, themeId } });
      }
      if (withSamples) await api.addSampleData({ params });
    },
    meta: { failures: 'local' },
    onError: (error) => {
      // What was done is kept: the theme and the samples have their own screens.
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id] });
      await navigate({ to: '/stores/$storeId', params });
    },
  });
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader title={t('title', { store: store.name })} description={t('description')} />
      <ThemeCards
        api={api}
        storeId={store.id}
        action={(theme) => {
          const isChosen =
            chosen === null ? theme.slug === PROVISIONED_THEME : chosen.id === theme.id;
          return (
            <Button
              variant={isChosen ? 'primary' : 'secondary'}
              aria-pressed={isChosen}
              onClick={() => {
                setChosen(theme);
              }}
            >
              {isChosen ? <CheckIcon aria-hidden /> : null}
              {t('choose', { name: theme.name })}
            </Button>
          );
        }}
      />
      <div className="flex items-start gap-3">
        <Checkbox
          id={id}
          checked={withSamples}
          onChange={(event) => {
            setWithSamples(event.target.checked);
          }}
        />
        <div className="flex flex-col gap-1">
          <Label htmlFor={id}>{t('samples')}</Label>
          <p className="text-sm text-fg-muted">{t('samplesHelp')}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={start.isPending}
          onClick={() => {
            start.mutate();
          }}
        >
          {t('continue')}
        </Button>
        <Button variant="ghost" asChild>
          <Link to="/stores/$storeId" params={params}>
            {t('skip')}
          </Link>
        </Button>
      </div>
    </div>
  );
}
