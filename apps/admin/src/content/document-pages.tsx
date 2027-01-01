// The pages that edit a page or an article: they load it, with the store's time zone, and lead back to
// the list it is in.
import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, type LinkProps } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, articleQuery, blogQuery, type MeStore, pageQuery } from '../api.ts';
import { RouteError } from '../components/route-states.tsx';
import { useStoreDetails } from '../stores/use-store-formatters.ts';
import { DocumentEditor } from './document-editor.tsx';

interface LoaderProps {
  readonly api: AdminApi;
  readonly store: MeStore;
}

function Loading(): JSX.Element {
  const t = useTranslations('admin.documents');
  return (
    <LoadingState label={t('loading')}>
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-64 w-full" />
    </LoadingState>
  );
}

function Back({ label, ...link }: LinkProps & { readonly label: string }): JSX.Element {
  return (
    <Link
      {...link}
      className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
    >
      <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
      {label}
    </Link>
  );
}

export function PageLoader({
  api,
  store,
  pageId,
}: LoaderProps & { readonly pageId: string | null }): JSX.Element {
  const t = useTranslations('admin.pages');
  const details = useStoreDetails();
  const page = useQuery({ ...pageQuery(api, store.id, pageId ?? ''), enabled: pageId !== null });
  if (page.isError) return <RouteError error={page.error} reset={() => void page.refetch()} />;
  if (details.isError) {
    return <RouteError error={details.error} reset={() => void details.refetch()} />;
  }
  if (details.data === undefined || (pageId !== null && page.data === undefined)) {
    return <Loading />;
  }
  return (
    <DocumentEditor
      api={api}
      store={store}
      kind="page"
      document={page.data ?? null}
      timeZone={details.data.timezone}
      back={
        <Back
          to="/stores/$storeId/content/pages"
          params={{ storeId: store.id }}
          label={t('title')}
        />
      }
    />
  );
}

export function ArticleLoader({
  api,
  store,
  blogId,
  articleId,
}: LoaderProps & { readonly blogId: string; readonly articleId: string | null }): JSX.Element {
  const details = useStoreDetails();
  const blog = useQuery(blogQuery(api, store.id, blogId));
  const article = useQuery({
    ...articleQuery(api, store.id, { blogId, articleId: articleId ?? '' }),
    enabled: articleId !== null,
  });
  const failed = [blog, article, details].find(({ isError }) => isError);
  if (failed?.error) {
    return <RouteError error={failed.error} reset={() => void failed.refetch()} />;
  }
  if (
    details.data === undefined ||
    blog.data === undefined ||
    (articleId !== null && article.data === undefined)
  ) {
    return <Loading />;
  }
  return (
    <DocumentEditor
      api={api}
      store={store}
      kind="article"
      blogId={blogId}
      document={article.data ?? null}
      timeZone={details.data.timezone}
      back={
        <Back
          to="/stores/$storeId/content/blogs/$blogId"
          params={{ storeId: store.id, blogId }}
          label={blog.data.title}
        />
      }
    />
  );
}
