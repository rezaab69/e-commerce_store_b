import { APP_CATEGORIES } from '@sb/contracts';
import { Badge, EmptyState, LoadingState, Page, PageHeader, Pagination, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { BlocksIcon, SearchXIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { marketplaceAppsQuery } from '../../../../../api.ts';
import { messageKeyOf } from '../../../../../errors.ts';
import { ChoiceFilter, SearchBox } from '../../../../../lists/filters.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../lists/pages.ts';
import { can } from '../../../../../shell/navigation.ts';
import { useCurrentStore } from '../route.tsx';

const PAGE_SIZE = 24;
const LINK = 'text-sm font-semibold underline underline-offset-2';

/** Apps (API-009; P8.5.1): what the marketplace has for the store. */
export const Route = createFileRoute('/_app/stores/$storeId/marketplace/')({
  validateSearch: z.object({
    q: z.string().trim().min(1).max(100).optional().catch(undefined),
    category: z.enum(APP_CATEGORIES).optional().catch(undefined),
    ...cursorSearchFields,
  }),
  component: MarketplacePage,
});

function MarketplacePage(): JSX.Element {
  const t = useTranslations('admin.marketplace');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { category, cursor, q } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const apps = useQuery(
    marketplaceAppsQuery(api, store.id, {
      limit: PAGE_SIZE,
      ...(q === undefined ? {} : { query: q }),
      ...(category === undefined ? {} : { category }),
      ...(cursor === undefined ? {} : { cursor }),
    }),
  );
  return (
    <Page>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <Link
              to="/stores/$storeId/settings/apps"
              params={{ storeId: store.id }}
              className={LINK}
            >
              {t('installedApps')}
            </Link>
            {can(store, 'themes:read') ? (
              <Link
                to="/stores/$storeId/online-store/theme-catalog"
                params={{ storeId: store.id }}
                className={LINK}
              >
                {t('themes')}
              </Link>
            ) : null}
          </>
        }
      />
      <search className="flex flex-wrap gap-3">
        <SearchBox
          label={t('search')}
          value={q ?? ''}
          onSearch={(text) => {
            void navigate({
              search: (current) => firstPage({ ...current, q: text === '' ? undefined : text }),
            });
          }}
        />
        <ChoiceFilter
          label={t('category')}
          anyLabel={t('anyCategory')}
          value={category}
          options={APP_CATEGORIES.map((value) => ({
            value,
            label: t(`categories.${messageKeyOf(value)}`),
          }))}
          onChange={(value) => {
            void navigate({ search: (current) => firstPage({ ...current, category: value }) });
          }}
        />
      </search>
      {apps.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-32 w-full" />
        </LoadingState>
      ) : apps.isError ? (
        <ListFailed error={apps.error} retry={() => void apps.refetch()} />
      ) : apps.data.data.length === 0 ? (
        q === undefined && category === undefined ? (
          <EmptyState
            icon={<BlocksIcon />}
            title={t('emptyTitle')}
            description={t('emptyDescription')}
          />
        ) : (
          <EmptyState
            icon={<SearchXIcon aria-hidden />}
            title={t('noMatchTitle')}
            description={t('noMatchDescription')}
          />
        )
      ) : (
        <>
          <ul aria-label={t('title')} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {apps.data.data.map((app) => (
              <li
                key={app.appId}
                className="flex flex-col gap-2 rounded-lg border border-border bg-surface-raised shadow-sm p-4 text-sm"
              >
                <h2 className="text-base font-semibold break-words">
                  <Link
                    to="/stores/$storeId/marketplace/$appId"
                    params={{ storeId: store.id, appId: app.appId }}
                    className="hover:underline"
                  >
                    {app.name}
                  </Link>
                </h2>
                <p dir="auto" className="flex-1 break-words">
                  {app.tagline}
                </p>
                <p className="text-fg-muted">{t('by', { developer: app.developer })}</p>
                <div className="flex flex-wrap gap-2">
                  <Badge>{t(`categories.${messageKeyOf(app.category)}`)}</Badge>
                  {app.isInstalled ? <Badge tone="success">{t('installed')}</Badge> : null}
                </div>
              </li>
            ))}
          </ul>
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={cursor !== undefined}
            hasNext={apps.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const next = apps.data.page.nextCursor;
              if (next === null) return;
              void navigate({ search: (current) => nextPage(current, next) });
            }}
          />
        </>
      )}
    </Page>
  );
}
