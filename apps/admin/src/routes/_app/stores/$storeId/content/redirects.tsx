import { ApiError } from '@sb/api-client';
import { SEARCH_MAX_LENGTH } from '@sb/contracts';
import {
  Badge,
  Banner,
  Button,
  DataTable,
  dataTableColumns,
  EmptyState,
  Input,
  Label,
  LoadingState,
  Page,
  PageHeader,
  Pagination,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { SignpostIcon, Trash2Icon } from 'lucide-react';
import { type JSX, useId, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { type Answer, redirectsQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { useDescribeFailure } from '../../../../../errors.ts';
import { SearchBox } from '../../../../../lists/filters.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../lists/pages.ts';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

type Redirect = Answer<'listRedirects'>['data'][number];

const redirectSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  ...cursorSearchFields,
});

/** Content → Redirects (CNT-004, P5.6.4): where addresses that no longer exist lead. */
export const Route = createFileRoute('/_app/stores/$storeId/content/redirects')({
  validateSearch: redirectSearch,
  component: RedirectsPage,
});

const PAGE_SIZE = 50;
/** As many problems of an import as are listed; their number is told. */
const PROBLEMS_SHOWN = 20;

function RedirectsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="content:read">
      <Redirects />
    </RequirePermission>
  );
}

function Redirects(): JSX.Element {
  const t = useTranslations('admin.redirects');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const editable = can(store, 'content:write');
  const redirects = useQuery(
    redirectsQuery(api, store.id, {
      limit: PAGE_SIZE,
      ...(search.q === undefined ? {} : { q: search.q }),
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  return (
    <Page>
      <PageHeader title={t('title')} description={t('description')} />
      {editable ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <AddRedirect />
          <ImportRedirects />
        </div>
      ) : null}
      <search>
        <SearchBox
          label={t('search')}
          value={search.q ?? ''}
          onSearch={(q) => {
            void navigate({
              search: (current) => firstPage({ ...current, q: q === '' ? undefined : q }),
            });
          }}
        />
      </search>
      {redirects.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : redirects.isError ? (
        <ListFailed error={redirects.error} retry={() => void redirects.refetch()} />
      ) : redirects.data.data.length === 0 ? (
        <EmptyState
          icon={<SignpostIcon aria-hidden />}
          title={t(search.q === undefined ? 'emptyTitle' : 'noMatchTitle')}
          description={t(search.q === undefined ? 'emptyDescription' : 'noMatchDescription')}
        />
      ) : (
        <>
          <RedirectTable redirects={redirects.data.data} editable={editable} />
          <Pagination
            label={t('pagination')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={redirects.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = redirects.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

function useRedirectsChanged(): () => Promise<void> {
  const store = useCurrentStore();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'redirects'] });
}

function AddRedirect(): JSX.Element {
  const t = useTranslations('admin.redirects');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const id = useId();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const changed = useRedirectsChanged();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [problems, setProblems] = useState<{ from?: string; to?: string }>({});
  const add = useMutation({
    mutationFn: () =>
      api.createRedirect({
        params: { storeId: store.id },
        body: { from: from.trim(), to: to.trim() },
      }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setFrom('');
      setTo('');
      toast({ title: t('added'), tone: 'success' });
      await changed();
    },
    onError: (error) => {
      const issues = error instanceof ApiError ? (error.problem?.errors ?? []) : [];
      const found = Object.fromEntries(
        issues.flatMap(({ path, message }) =>
          path === 'from' || path === 'to' ? [[path, message]] : [],
        ),
      );
      setProblems(found);
      if (Object.keys(found).length > 0) return;
      toast({ title: t('addFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const field = (name: 'from' | 'to', value: string, onChange: (value: string) => void) => {
    const problem = problems[name];
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-${name}`}>{t(`fields.${name}`)}</Label>
        <Input
          id={`${id}-${name}`}
          dir="ltr"
          value={value}
          placeholder={t(`placeholders.${name}`)}
          aria-invalid={problem === undefined ? undefined : true}
          aria-describedby={problem === undefined ? undefined : `${id}-${name}-error`}
          onChange={(event) => {
            onChange(event.target.value);
            setProblems({});
          }}
        />
        {problem === undefined ? null : (
          <p id={`${id}-${name}-error`} className="text-sm text-danger">
            {problem}
          </p>
        )}
      </div>
    );
  };
  return (
    <Section title={t('addTitle')} description={t('addDescription')}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const missing = {
            ...(from.trim() === '' ? { from: t('required') } : {}),
            ...(to.trim() === '' ? { to: t('required') } : {}),
          };
          setProblems(missing);
          if (Object.keys(missing).length === 0) add.mutate();
        }}
      >
        {field('from', from, setFrom)}
        {field('to', to, setTo)}
        <Button type="submit" className="self-start" disabled={add.isPending}>
          {t('add')}
        </Button>
      </form>
    </Section>
  );
}

function ImportRedirects(): JSX.Element {
  const t = useTranslations('admin.redirects');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const describeFailure = useDescribeFailure();
  const changed = useRedirectsChanged();
  const load = useMutation({
    mutationFn: async (file: File) =>
      api.importRedirects({ params: { storeId: store.id }, body: { csv: await file.text() } }),
    meta: { failures: 'local' },
    onSuccess: changed,
    onSettled: () => {
      // The same file, put right, may be chosen again.
      if (inputRef.current !== null) inputRef.current.value = '';
    },
  });
  const { data: result } = load;
  return (
    <Section title={t('importTitle')} description={t('importDescription')}>
      <Label htmlFor={id}>{t('file')}</Label>
      <Input
        ref={inputRef}
        id={id}
        type="file"
        accept=".csv,text/csv"
        disabled={load.isPending}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) load.mutate(file);
        }}
      />
      <div aria-live="polite" className="flex flex-col gap-2">
        {load.isError ? (
          <Banner
            tone="danger"
            title={t('importFailed')}
            description={describeFailure(load.error)}
          />
        ) : null}
        {result === undefined ? null : (
          <Banner
            tone={result.problems.length === 0 ? 'info' : 'warning'}
            title={t('imported', { created: result.created, updated: result.updated })}
            {...(result.problems.length === 0
              ? {}
              : { description: t('leftOut', { count: result.problems.length }) })}
          />
        )}
        {result === undefined || result.problems.length === 0 ? null : (
          <ul className="list-disc ps-5 text-sm">
            {result.problems.slice(0, PROBLEMS_SHOWN).map(({ line, code, message }) => (
              <li key={`${String(line)}-${code}`}>{t('problem', { line, message })}</li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

const columns = dataTableColumns<Redirect>();

function RedirectTable({
  redirects,
  editable,
}: {
  readonly redirects: readonly Redirect[];
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.redirects');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const changed = useRedirectsChanged();
  const remove = useMutation({
    mutationFn: (redirectId: string) =>
      api.deleteRedirect({ params: { storeId: store.id, redirectId } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      toast({ title: t('deleted'), tone: 'success' });
      await changed();
    },
    onError: (error) => {
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const { mutate, isPending } = remove;
  const definitions = useMemo(
    () => [
      columns.accessor('from', {
        header: t('columns.from'),
        cell: ({ getValue }) => <code dir="ltr">{getValue()}</code>,
      }),
      columns.accessor('to', {
        header: t('columns.to'),
        cell: ({ getValue }) => <code dir="ltr">{getValue()}</code>,
      }),
      columns.accessor('kind', {
        header: t('columns.kind'),
        cell: ({ getValue }) => <Badge>{t(`kinds.${getValue()}`)}</Badge>,
      }),
      columns.display({
        id: 'actions',
        header: () => <span className="sr-only">{t('columns.actions')}</span>,
        cell: ({ row }) =>
          editable ? (
            <Button
              variant="danger-ghost"
              size="icon"
              aria-label={t('deleteOf', { from: row.original.from })}
              disabled={isPending}
              onClick={() => {
                mutate(row.original.id);
              }}
            >
              <Trash2Icon aria-hidden />
            </Button>
          ) : null,
      }),
    ],
    [t, editable, isPending, mutate],
  );
  return (
    <DataTable
      data={redirects}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['kind', 'actions'] }}
      caption={t('title')}
    />
  );
}
