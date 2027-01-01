import {
  Button,
  EmptyState,
  LoadingState,
  Page,
  Pagination,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ScrollTextIcon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { useBrowserName } from '../../../../../account/browser-name.ts';
import { type AuditLogEntry, auditLogQuery, membersQuery } from '../../../../../api.ts';
import { useAuditText } from '../../../../../audit/audit-text.ts';
import { ExportDialog } from '../../../../../bulk/export-dialog.tsx';
import { ChoiceFilter, FilterField, IN_FIELD } from '../../../../../lists/filters.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../lists/pages.ts';
import { dayEnd, dayStart } from '../../../../../orders/order-text.ts';
import { SettingsHeader } from '../../../../../settings/settings-page.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreDetails, useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';
import { DateInput } from '../../../../../components/date-input.tsx';

const auditSearch = z.object({
  person: z.string().startsWith('usr_').max(60).optional().catch(undefined),
  area: z
    .string()
    .regex(/^[a-z_]{1,40}$/)
    .optional()
    .catch(undefined),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
  ...cursorSearchFields,
});

type AuditSearch = z.output<typeof auditSearch>;

/** Settings → Audit log: who did what, when and from where (IDN-008; P7.5.5). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/audit-log')({
  validateSearch: auditSearch,
  component: AuditLogPage,
});

const PAGE_SIZE = 50;

function AuditLogPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="audit:read">
      <AuditLog />
    </RequirePermission>
  );
}

function AuditLog(): JSX.Element {
  const t = useTranslations('admin.audit');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const text = useAuditText();
  const timeZone = useStoreDetails().data?.timezone;
  const [exporting, setExporting] = useState(false);
  const dated = search.from !== undefined || search.to !== undefined;
  const from = timeZone && search.from ? dayStart(search.from, timeZone) : undefined;
  const to = timeZone && search.to ? dayEnd(search.to, timeZone) : undefined;
  // What both the list and its export are narrowed to.
  const narrowed = {
    ...(search.person === undefined ? {} : { actorId: search.person }),
    ...(search.area === undefined ? {} : { area: search.area }),
    ...(from === undefined ? {} : { occurredFrom: from }),
    ...(to === undefined ? {} : { occurredBefore: to }),
  };
  const entries = useQuery({
    ...auditLogQuery(api, store.id, {
      limit: PAGE_SIZE,
      ...narrowed,
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
    // The store's days cannot be told before its time zone is known.
    enabled: !dated || timeZone !== undefined,
  });
  // The members' names are for those who manage them; others choose a person in the list below.
  const members = useQuery({
    ...membersQuery(api, store.id),
    enabled: can(store, 'staff:manage'),
  });
  const filter = (change: Partial<AuditSearch>) => {
    void navigate({ search: (current) => firstPage({ ...current, ...change }) });
  };
  const people = new Map<string, string>();
  for (const { userId, name } of members.data?.data ?? []) people.set(userId, name);
  for (const { actor } of entries.data?.data ?? []) {
    if (actor.id !== null && !people.has(actor.id)) people.set(actor.id, text.actor(actor));
  }
  if (search.person !== undefined && !people.has(search.person)) {
    people.set(search.person, t('onePerson'));
  }
  const filtered = search.person !== undefined || search.area !== undefined || dated;

  return (
    <Page>
      <SettingsHeader
        storeId={store.id}
        title={t('title')}
        description={t('description')}
        actions={
          <Button
            variant="secondary"
            disabled={
              (dated && timeZone === undefined) ||
              (!filtered && search.cursor === undefined && entries.data?.data.length === 0)
            }
            onClick={() => {
              setExporting(true);
            }}
          >
            {t('export')}
          </Button>
        }
      />
      <ExportDialog
        store={store}
        kind="audit_export"
        filters={narrowed}
        open={exporting}
        onOpenChange={setExporting}
      />
      <search className="flex flex-wrap items-center gap-2">
        <ChoiceFilter
          label={t('person')}
          value={search.person}
          anyLabel={t('anyone')}
          options={[...people].map(([value, label]) => ({ value, label }))}
          onChange={(person) => {
            filter({ person });
          }}
        />
        <ChoiceFilter
          label={t('area')}
          value={search.area}
          anyLabel={t('everything')}
          options={text.areas}
          onChange={(area) => {
            filter({ area });
          }}
        />
        <DayField
          label={t('from')}
          value={search.from}
          max={search.to}
          onChange={(day) => {
            filter({ from: day });
          }}
        />
        <DayField
          label={t('to')}
          value={search.to}
          min={search.from}
          onChange={(day) => {
            filter({ to: day });
          }}
        />
        {filtered ? (
          <Button
            variant="ghost"
            onClick={() => {
              void navigate({ search: {} });
            }}
          >
            {tLists('clearFilters')}
          </Button>
        ) : null}
      </search>
      {entries.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : entries.isError ? (
        <ListFailed error={entries.error} retry={() => void entries.refetch()} />
      ) : entries.data.data.length === 0 ? (
        <EmptyState
          icon={<ScrollTextIcon aria-hidden />}
          title={t(filtered ? 'noMatchTitle' : 'emptyTitle')}
          description={t(filtered ? 'noMatchDescription' : 'emptyDescription')}
        />
      ) : (
        <>
          <Entries entries={entries.data.data} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={entries.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = entries.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

function DayField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  readonly label: string;
  readonly value: string | undefined;
  readonly min?: string | undefined;
  readonly max?: string | undefined;
  readonly onChange: (day: string | undefined) => void;
}): JSX.Element {
  const id = useId();
  return (
    <FilterField id={id} label={label}>
      <DateInput
        id={id}
        className={IN_FIELD}
        value={value ?? ''}
        min={min}
        max={max}
        onChange={(day) => {
          onChange(day === '' ? undefined : day);
        }}
      />
    </FilterField>
  );
}

function Entries({ entries }: { readonly entries: readonly AuditLogEntry[] }): JSX.Element {
  const t = useTranslations('admin.audit');
  const text = useAuditText();
  const formatters = useStoreFormatters();
  const browserName = useBrowserName();
  return (
    <TableCard>
      <Table stacked>
        <TableCaption className="sr-only">{t('title')}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>{t('columns.when')}</TableHead>
            <TableHead>{t('columns.who')}</TableHead>
            <TableHead>{t('columns.what')}</TableHead>
            <TableHead>{t('columns.where')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => (
            <TableRow key={entry.id}>
              <TableCell className="align-top whitespace-nowrap">
                {formatters.dateTime(new Date(entry.occurredAt))}
              </TableCell>
              <TableCell className="align-top">
                <bdi>{text.actor(entry.actor)}</bdi>
              </TableCell>
              <TableCell className="align-top">
                <span className="font-medium">{text.action(entry.action)}</span>
                <Details entry={entry} />
              </TableCell>
              <TableCell className="align-top text-sm">
                {entry.ip === null && entry.userAgent === null ? (
                  '–'
                ) : (
                  <>
                    <bdi>{entry.ip ?? '–'}</bdi>
                    <br />
                    <span className="text-fg-muted">{browserName(entry.userAgent)}</span>
                  </>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  );
}

const valueText = (value: unknown): string =>
  typeof value === 'string' ? value : JSON.stringify(value);

/** What changed, by the API's own names of the fields: for whoever looks into one entry. */
function Details({ entry }: { readonly entry: AuditLogEntry }): JSX.Element | null {
  const t = useTranslations('admin.audit');
  const facts = [
    ...(entry.resourceId === null ? [] : [['id', entry.resourceId] as const]),
    ...Object.entries(entry.summary),
  ];
  if (facts.length === 0) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-fg-muted">{t('details')}</summary>
      <dl dir="ltr" className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {facts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-fg-muted">{name}</dt>
            <dd className="break-all">{valueText(value)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
