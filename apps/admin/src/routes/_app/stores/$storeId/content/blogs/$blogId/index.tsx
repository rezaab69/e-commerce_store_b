import { SEARCH_MAX_LENGTH } from '@sb/contracts';
import { systemClock } from '@sb/core';
import {
  Button,
  ConfirmDialog,
  DataTable,
  dataTableColumns,
  EmptyState,
  LoadingState,
  Page,
  PageHeader,
  Pagination,
  RowTitle,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeftIcon, NewspaperIcon, SearchXIcon } from 'lucide-react';
import { type JSX, useMemo, useState } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { type Answer, articlesQuery, type Blog, blogQuery } from '../../../../../../../api.ts';
import { RouteError } from '../../../../../../../components/route-states.tsx';
import { BlogDialog } from '../../../../../../../content/blog-dialog.tsx';
import { Visibility } from '../../../../../../../content/visibility.tsx';
import { useDescribeFailure } from '../../../../../../../errors.ts';
import { SearchBox } from '../../../../../../../lists/filters.tsx';
import { ListFailed } from '../../../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../../../lists/pages.ts';
import { can } from '../../../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../../route.tsx';

type ArticleSummary = Answer<'listArticles'>['data'][number];

const articleSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  ...cursorSearchFields,
});

/** A blog with its articles (CNT-003, P5.6.2). */
export const Route = createFileRoute('/_app/stores/$storeId/content/blogs/$blogId/')({
  validateSearch: articleSearch,
  component: BlogPage,
});

const PAGE_SIZE = 25;

function BlogPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="content:read">
      <BlogLoader />
    </RequirePermission>
  );
}

function BlogLoader(): JSX.Element {
  const t = useTranslations('admin.blogs');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { blogId } = Route.useParams();
  const blog = useQuery(blogQuery(api, store.id, blogId));
  if (blog.isError) return <RouteError error={blog.error} reset={() => void blog.refetch()} />;
  if (blog.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 w-full" />
      </LoadingState>
    );
  }
  return <Articles blog={blog.data} />;
}

function Articles({ blog }: { readonly blog: Blog }): JSX.Element {
  const t = useTranslations('admin.blogs');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [editing, setEditing] = useState(false);
  const editable = can(store, 'content:write');
  const articles = useQuery(
    articlesQuery(api, store.id, blog.id, {
      limit: PAGE_SIZE,
      ...(search.q === undefined ? {} : { q: search.q }),
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  const add = editable ? (
    <Button asChild>
      <Link
        to="/stores/$storeId/content/blogs/$blogId/articles/new"
        params={{ storeId: store.id, blogId: blog.id }}
      >
        {t('addArticle')}
      </Link>
    </Button>
  ) : undefined;
  return (
    <Page>
      <PageHeader
        title={blog.title}
        back={
          <Link
            to="/stores/$storeId/content/blogs"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('title')}
          </Link>
        }
        actions={
          editable ? (
            <div className="flex flex-wrap gap-2">
              <DeleteBlog blog={blog} />
              <Button
                variant="secondary"
                onClick={() => {
                  setEditing(true);
                }}
              >
                {t('edit')}
              </Button>
              {add}
            </div>
          ) : null
        }
      />
      <search>
        <SearchBox
          label={t('searchArticles')}
          value={search.q ?? ''}
          onSearch={(q) => {
            void navigate({
              search: (current) => firstPage({ ...current, q: q === '' ? undefined : q }),
            });
          }}
        />
      </search>
      {articles.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : articles.isError ? (
        <ListFailed error={articles.error} retry={() => void articles.refetch()} />
      ) : articles.data.data.length === 0 ? (
        search.q === undefined ? (
          <EmptyState
            icon={<NewspaperIcon aria-hidden />}
            title={t('noArticlesTitle')}
            description={t('noArticlesDescription')}
            action={add}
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
          <ArticleTable blog={blog} articles={articles.data.data} />
          <Pagination
            label={t('pagination')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={articles.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = articles.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
      <BlogDialog
        api={api}
        store={store}
        blog={blog}
        open={editing}
        onOpenChange={setEditing}
        onSaved={() => undefined}
      />
    </Page>
  );
}

const columns = dataTableColumns<ArticleSummary>();

function ArticleTable({
  blog,
  articles,
}: {
  readonly blog: Blog;
  readonly articles: readonly ArticleSummary[];
}): JSX.Element {
  const t = useTranslations('admin.blogs');
  const store = useCurrentStore();
  const navigate = useNavigate();
  const [now] = useState(() => systemClock.now());
  const definitions = useMemo(
    () => [
      columns.accessor('title', {
        header: t('columns.article'),
        cell: ({ row }) => (
          <RowTitle>
            <Link
              to="/stores/$storeId/content/blogs/$blogId/articles/$articleId"
              params={{ storeId: store.id, blogId: blog.id, articleId: row.original.id }}
              className="font-medium hover:underline"
            >
              {row.original.title}
            </Link>
          </RowTitle>
        ),
      }),
      columns.accessor('authorName', {
        header: t('columns.author'),
        cell: ({ getValue }) => getValue() ?? '—',
      }),
      columns.accessor('publishedAt', {
        header: t('columns.visibility'),
        cell: ({ getValue }) => <Visibility publishedAt={getValue()} now={now} />,
      }),
    ],
    [t, store.id, blog.id, now],
  );
  return (
    <DataTable
      data={articles}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['publishedAt'] }}
      caption={t('articles')}
      onOpenRow={(article) => {
        void navigate({
          to: '/stores/$storeId/content/blogs/$blogId/articles/$articleId',
          params: { storeId: store.id, blogId: blog.id, articleId: article.id },
        });
      }}
    />
  );
}

function DeleteBlog({ blog }: { readonly blog: Blog }): JSX.Element {
  const t = useTranslations('admin.blogs');
  const tDialog = useTranslations('ui.dialog');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () =>
      api.deleteBlog({
        params: { storeId: store.id, blogId: blog.id },
        expectedVersion: blog.version,
      }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setOpen(false);
      toast({ title: t('deleted', { title: blog.title }), tone: 'success' });
      await navigate({ to: '/stores/$storeId/content/blogs', params: { storeId: store.id } });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'blogs', 'list'] });
    },
    onError: (error) => {
      setOpen(false);
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <>
      <Button
        variant="danger-outline"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('delete')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('deleteTitle', { title: blog.title })}
        description={t('deleteDescription', { count: blog.articlesCount })}
        confirmLabel={t('deleteConfirm')}
        cancelLabel={t('dialog.cancel')}
        closeLabel={tDialog('close')}
        tone="danger"
        pending={remove.isPending}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </>
  );
}
