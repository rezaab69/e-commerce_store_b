import { CURSOR_MAX_LENGTH, StoreId, UserId } from '@sb/contracts';
import { Button, Input, PageHeader } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { Moment } from '../../components/facts.tsx';
import { Pager } from '../../components/pager.tsx';
import { Rows } from '../../components/rows.tsx';
import { LINK } from '../../components/store-rows.tsx';

export const Route = createFileRoute('/_console/audit-log')({
  validateSearch: z.object({
    storeId: StoreId.optional().catch(undefined),
    actorId: UserId.optional().catch(undefined),
    /** Also what merchants and their accounts did. */
    everybody: z.boolean().optional().catch(undefined),
    cursor: z.string().max(CURSOR_MAX_LENGTH).optional().catch(undefined),
  }),
  component: AuditLogPage,
});

function AuditLogPage(): JSX.Element {
  const t = useTranslations('auditLog');
  const { api } = Route.useRouteContext();
  const { actorId, cursor, everybody = false, storeId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery({
    queryKey: ['audit-log', storeId, actorId, everybody, cursor],
    queryFn: () =>
      api.listPlatformAuditLog({
        query: {
          staffOnly: everybody ? 'false' : 'true',
          ...(storeId === undefined ? {} : { storeId }),
          ...(actorId === undefined ? {} : { actorId }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      }),
  });
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <Filters />
      <Rows
        caption={t('title')}
        empty={t('none')}
        rows={data.data}
        rowKey={({ id }) => id}
        columns={[
          { name: t('when'), cell: ({ occurredAt }) => <Moment at={occurredAt} /> },
          { name: t('who'), cell: ({ actorEmail, actorType }) => actorEmail ?? actorType },
          { name: t('action'), cell: ({ action }) => <code>{action}</code> },
          {
            name: t('subject'),
            cell: ({ resourceId, storeId: store }) =>
              store === null ? (
                <span className="wrap-anywhere">{resourceId}</span>
              ) : (
                <Link to="/stores/$storeId" params={{ storeId: store }} className={LINK}>
                  {t('store')}
                </Link>
              ),
          },
          {
            name: t('details'),
            cell: ({ summary }) => (
              <dl className="text-sm">
                {Object.entries(summary).map(([name, value]) => (
                  <div key={name} className="flex gap-1">
                    <dt className="text-fg-muted">{name}:</dt>
                    <dd className="wrap-anywhere">
                      {typeof value === 'string' ? value : JSON.stringify(value)}
                    </dd>
                  </div>
                ))}
              </dl>
            ),
          },
          { name: t('ip'), cell: ({ ip }) => ip ?? '' },
        ]}
      />
      <Pager
        cursor={cursor}
        next={data.page.nextCursor}
        onCursor={(next) => {
          void navigate({ search: (search) => ({ ...search, cursor: next }) });
        }}
      />
    </>
  );
}

/** By a store, by who did it, and whether by staff alone. */
function Filters(): JSX.Element {
  const t = useTranslations('auditLog');
  const { actorId, everybody = false, storeId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [text, setText] = useState(storeId ?? actorId ?? '');
  const wrong = text.trim() !== '' && !StoreId.or(UserId).safeParse(text.trim()).success;
  return (
    <form
      role="search"
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (wrong) return;
        void navigate({
          search: {
            storeId: StoreId.safeParse(text.trim()).data,
            actorId: UserId.safeParse(text.trim()).data,
            everybody: everybody ? true : undefined,
          },
        });
      }}
    >
      <label className="flex min-w-64 flex-1 flex-col gap-1.5 text-sm text-fg-muted">
        {t('filterHelp')}
        <Input
          type="search"
          value={text}
          aria-invalid={wrong}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </label>
      <Button type="submit">{t('filter')}</Button>
      <Button
        type="button"
        variant="secondary"
        aria-pressed={everybody}
        onClick={() => {
          void navigate({
            search: { storeId, actorId, everybody: everybody ? undefined : true },
          });
        }}
      >
        {t(everybody ? 'staffOnly' : 'everybody')}
      </Button>
    </form>
  );
}
