// The emails a store sent lately, and what became of each (P4.10.3).
import {
  Badge,
  type BadgeProps,
  DataTable,
  dataTableColumns,
  LoadingState,
  Pagination,
  Skeleton,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useRouteContext } from '@tanstack/react-router';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';

import { type EmailMessage, emailMessagesQuery, type MeStore } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { messageKeyOf } from '../errors.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { type CursorSearch, nextPage, previousPage } from '../lists/pages.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';

const PAGE_SIZE = 25;

const TONES: Readonly<Record<EmailMessage['status'], NonNullable<BadgeProps['tone']>>> = {
  queued: 'neutral',
  sending: 'neutral',
  sent: 'success',
  failed: 'danger',
  bounced: 'danger',
  complained: 'warning',
};

export function EmailLog({
  store,
  search,
  onPage,
}: {
  readonly store: MeStore;
  readonly search: CursorSearch;
  /** Goes to another page of the log. */
  readonly onPage: (
    change: <S extends object>(search: S & CursorSearch) => S & CursorSearch,
  ) => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.notifications.log');
  const tLists = useTranslations('admin.lists');
  const tPage = useTranslations('admin.settings.notifications');
  const { api } = useRouteContext({ from: '/_app/stores/$storeId' });
  const emails = useQuery(
    emailMessagesQuery(api, store.id, {
      limit: PAGE_SIZE,
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  return (
    <Section title={t('title')} description={t('help')}>
      {emails.isPending ? (
        <LoadingState label={tPage('loading')}>
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : emails.isError ? (
        <ListFailed error={emails.error} retry={() => void emails.refetch()} />
      ) : emails.data.data.length === 0 && search.cursor === undefined ? (
        <p className="text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <>
          <EmailTable store={store} emails={emails.data.data} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={emails.data.page.nextCursor !== null}
            onPrevious={() => {
              onPage(previousPage);
            }}
            onNext={() => {
              const cursor = emails.data.page.nextCursor;
              if (cursor !== null) onPage((current) => nextPage(current, cursor));
            }}
          />
        </>
      )}
    </Section>
  );
}

const columns = dataTableColumns<EmailMessage>();

function EmailTable({
  store,
  emails,
}: {
  readonly store: MeStore;
  readonly emails: readonly EmailMessage[];
}): JSX.Element {
  const t = useTranslations('admin.settings.notifications.log');
  const definitions = useMemo(
    () => [
      columns.accessor('type', {
        header: t('columns.email'),
        cell: ({ row: { original: email } }) => <EmailName store={store} email={email} />,
      }),
      columns.accessor('to', {
        header: t('columns.to'),
        cell: ({ getValue }) => <span className="break-all">{getValue()}</span>,
      }),
      columns.accessor('status', {
        header: t('columns.status'),
        cell: ({ row: { original: email } }) => (
          <div className="flex flex-col items-start gap-1">
            <Badge tone={TONES[email.status]}>{t(`statuses.${email.status}`)}</Badge>
            {email.error === null ? null : (
              <span className="text-sm break-words text-fg-muted">{email.error}</span>
            )}
          </div>
        ),
      }),
      columns.accessor('createdAt', {
        header: t('columns.created'),
        cell: ({ getValue }) => <CreatedAt value={getValue()} />,
      }),
    ],
    [t, store],
  );
  return (
    <DataTable
      data={emails}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['status'] }}
      caption={t('title')}
    />
  );
}

function EmailName({
  store,
  email: { type, subject, test, orderId },
}: {
  readonly store: MeStore;
  readonly email: EmailMessage;
}): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  return (
    <div className="flex flex-col items-start">
      <span className="font-medium">
        {t(`types.${messageKeyOf(type)}`)}
        {test ? (
          <Badge className="ms-2" tone="neutral">
            {t('log.test')}
          </Badge>
        ) : null}
      </span>
      <span className="text-sm text-fg-muted">{subject ?? t('log.noSubject')}</span>
      {orderId === null ? null : (
        <Link
          to="/stores/$storeId/orders/$orderId"
          params={{ storeId: store.id, orderId }}
          className="text-sm text-link"
        >
          {t('log.order')}
        </Link>
      )}
    </div>
  );
}

function CreatedAt({ value }: { readonly value: string }): string {
  return useStoreFormatters().dateTime(new Date(value), 'short');
}
