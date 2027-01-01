import { BLOGS_MAX } from '@sb/contracts';
import {
  Button,
  DataTable,
  dataTableColumns,
  EmptyState,
  LoadingState,
  Page,
  PageHeader,
  RowTitle,
  Skeleton,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { NewspaperIcon } from 'lucide-react';
import { type JSX, useMemo, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type Blog, blogsQuery } from '../../../../../../api.ts';
import { BlogDialog } from '../../../../../../content/blog-dialog.tsx';
import { ListFailed } from '../../../../../../lists/list-failed.tsx';
import { can } from '../../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../../route.tsx';

/** Content → Blogs (CNT-003, P5.6.2): a store has a few, each with its articles. */
export const Route = createFileRoute('/_app/stores/$storeId/content/blogs/')({
  component: BlogsPage,
});

function BlogsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="content:read">
      <Blogs />
    </RequirePermission>
  );
}

function Blogs(): JSX.Element {
  const t = useTranslations('admin.blogs');
  const store = useCurrentStore();
  const navigate = useNavigate();
  const { api } = Route.useRouteContext();
  const blogs = useQuery(blogsQuery(api, store.id));
  const [adding, setAdding] = useState(false);
  const full = (blogs.data?.data.length ?? 0) >= BLOGS_MAX;
  const add = can(store, 'content:write') ? (
    <Button
      disabled={full}
      {...(full ? { title: t('full', { maximum: BLOGS_MAX }) } : {})}
      onClick={() => {
        setAdding(true);
      }}
    >
      {t('add')}
    </Button>
  ) : undefined;
  return (
    <Page>
      <PageHeader title={t('title')} description={t('description')} actions={add ?? null} />
      {blogs.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : blogs.isError ? (
        <ListFailed error={blogs.error} retry={() => void blogs.refetch()} />
      ) : blogs.data.data.length === 0 ? (
        <EmptyState
          icon={<NewspaperIcon aria-hidden />}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          action={add}
        />
      ) : (
        <BlogTable blogs={blogs.data.data} />
      )}
      <BlogDialog
        api={api}
        store={store}
        blog={null}
        open={adding}
        onOpenChange={setAdding}
        onSaved={({ id }) => {
          void navigate({
            to: '/stores/$storeId/content/blogs/$blogId',
            params: { storeId: store.id, blogId: id },
          });
        }}
      />
    </Page>
  );
}

const columns = dataTableColumns<Blog>();

function BlogTable({ blogs }: { readonly blogs: readonly Blog[] }): JSX.Element {
  const t = useTranslations('admin.blogs');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const navigate = useNavigate();
  const definitions = useMemo(
    () => [
      columns.accessor('title', {
        header: t('columns.blog'),
        cell: ({ row }) => (
          <RowTitle>
            <Link
              to="/stores/$storeId/content/blogs/$blogId"
              params={{ storeId: store.id, blogId: row.original.id }}
              className="font-medium hover:underline"
            >
              {row.original.title}
            </Link>
          </RowTitle>
        ),
      }),
      columns.accessor('handle', {
        header: t('columns.address'),
        cell: ({ getValue }) => (
          <code dir="ltr" className="text-sm">
            {`/blogs/${getValue()}`}
          </code>
        ),
      }),
      columns.accessor('articlesCount', {
        header: t('columns.articles'),
        cell: ({ getValue }) => formatters.number(getValue()),
      }),
    ],
    [t, store.id, formatters],
  );
  return (
    <DataTable
      data={blogs}
      columns={definitions}
      getRowId={({ id }) => id}
      endColumns={['articlesCount']}
      caption={t('title')}
      onOpenRow={(blog) => {
        void navigate({
          to: '/stores/$storeId/content/blogs/$blogId',
          params: { storeId: store.id, blogId: blog.id },
        });
      }}
    />
  );
}
