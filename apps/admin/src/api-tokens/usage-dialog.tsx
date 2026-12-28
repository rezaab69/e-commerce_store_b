// What an API token called in the last 30 days (P8.1.3, P8.1.4), the operations that will go first
// among what its owner has to know.
import {
  Banner,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  LoadingState,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, type ApiToken, apiTokenUsageQuery, type MeStore } from '../api.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { useFormattersOf } from '../stores/use-store-formatters.ts';

const DAYS = 30;

export function UsageDialog({
  api,
  store,
  token,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly token: ApiToken;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.apiTokens');
  const tDialog = useTranslations('ui.dialog');
  const format = useFormattersOf(api, store.id);
  const usage = useQuery(apiTokenUsageQuery(api, store.id, token.id, DAYS));
  const operations = usage.data?.operations ?? [];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('usageOf', { name: token.name })}</DialogTitle>
          <DialogDescription>{t('usageDescription', { count: DAYS })}</DialogDescription>
        </DialogHeader>
        {usage.isError ? (
          <ListFailed error={usage.error} retry={() => void usage.refetch()} />
        ) : usage.data === undefined ? (
          <LoadingState label={t('loadingUsage')}>
            <Skeleton className="h-32 w-full" />
          </LoadingState>
        ) : operations.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('unused')}</p>
        ) : (
          <>
            {operations.map(({ operationId, deprecated }) =>
              deprecated === null ? null : (
                <Banner
                  key={operationId}
                  tone="warning"
                  title={t('deprecated', {
                    operation: operationId,
                    day: format.date(new Date(`${deprecated.sunset}T12:00:00Z`), 'long'),
                  })}
                  {...(deprecated.replacedBy === null
                    ? {}
                    : { description: t('replacedBy', { operation: deprecated.replacedBy }) })}
                />
              ),
            )}
            <div className="max-h-96 overflow-y-auto">
              <Table>
                <TableCaption className="sr-only">
                  {t('usageOf', { name: token.name })}
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('columns.operation')}</TableHead>
                    <TableHead className="text-end">{t('columns.requests')}</TableHead>
                    <TableHead className="text-end">{t('columns.refused')}</TableHead>
                    <TableHead className="text-end">{t('columns.rateLimited')}</TableHead>
                    <TableHead className="text-end">{t('columns.failed')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {operations.map(({ operationId, requests, refused, rateLimited, failed }) => (
                    <TableRow key={operationId}>
                      <TableCell>
                        <bdi className="font-mono text-xs">{operationId}</bdi>
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {format.number(requests)}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {format.number(refused)}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {format.number(rateLimited)}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {format.number(failed)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
