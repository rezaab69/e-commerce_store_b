// Where the account is signed in, and who signed in or tried to (P7.5.4; IDN-002).
import {
  Badge,
  Button,
  LoadingState,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, sessionsQuery, signInsQuery } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { messageKeyOf, useDescribeFailure } from '../errors.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { useBrowserName } from './browser-name.ts';
import { useAccountFormatters } from './use-account-formatters.ts';

interface OfApi {
  readonly api: AdminApi;
}

export function SessionsSection({ api }: OfApi): JSX.Element {
  const t = useTranslations('admin.accountSecurity.sessions');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const queryClient = useQueryClient();
  const formatters = useAccountFormatters();
  const browserName = useBrowserName();
  const sessions = useQuery(sessionsQuery(api));
  const end = useMutation({
    // One session, or every other when none is named.
    mutationFn: (sessionId: string | null) =>
      sessionId === null ? api.revokeOtherSessions() : api.revokeSession({ params: { sessionId } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sessionsQuery(api).queryKey });
      toast({ title: t('ended') });
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const all = sessions.data?.data ?? [];
  return (
    <Section
      title={t('title')}
      description={t('description')}
      actions={
        all.length > 1 ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={end.isPending}
            onClick={() => {
              end.mutate(null);
            }}
          >
            {t('endOthers')}
          </Button>
        ) : null
      }
    >
      {sessions.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-16 w-full" />
        </LoadingState>
      ) : sessions.isError ? (
        <ListFailed error={sessions.error} retry={() => void sessions.refetch()} />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {all.map((session) => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex flex-col gap-0.5 text-sm">
                <span className="flex items-center gap-2 font-medium">
                  {browserName(session.userAgent)}
                  {session.current ? <Badge tone="success">{t('current')}</Badge> : null}
                </span>
                <span className="text-fg-muted">
                  {t('lastSeen', {
                    date: formatters.dateTime(new Date(session.lastSeenAt)),
                    ip: session.ip ?? '–',
                  })}
                </span>
              </div>
              {session.current ? null : (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={end.isPending}
                  onClick={() => {
                    end.mutate(session.id);
                  }}
                >
                  {t('end')}
                  <span className="sr-only">{browserName(session.userAgent)}</span>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function SignInsSection({ api }: OfApi): JSX.Element {
  const t = useTranslations('admin.accountSecurity.signIns');
  const formatters = useAccountFormatters();
  const browserName = useBrowserName();
  const signIns = useQuery(signInsQuery(api));
  return (
    <Section title={t('title')} description={t('description')}>
      {signIns.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-24 w-full" />
        </LoadingState>
      ) : signIns.isError ? (
        <ListFailed error={signIns.error} retry={() => void signIns.refetch()} />
      ) : signIns.data.data.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('none')}</p>
      ) : (
        <Table stacked>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.when')}</TableHead>
              <TableHead>{t('columns.outcome')}</TableHead>
              <TableHead>{t('columns.browser')}</TableHead>
              <TableHead>{t('columns.ip')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {signIns.data.data.map((signIn) => (
              <TableRow key={signIn.id}>
                <TableCell className="whitespace-nowrap">
                  {formatters.dateTime(new Date(signIn.occurredAt))}
                </TableCell>
                <TableCell>
                  <Badge tone={signIn.outcome === 'succeeded' ? 'success' : 'warning'}>
                    {signIn.outcome === 'succeeded'
                      ? t(`methods.${messageKeyOf(signIn.method)}`)
                      : t(`outcomes.${messageKeyOf(signIn.outcome)}`)}
                  </Badge>
                </TableCell>
                <TableCell>{browserName(signIn.userAgent)}</TableCell>
                <TableCell>
                  <bdi>{signIn.ip ?? '–'}</bdi>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}
