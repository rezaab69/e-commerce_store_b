// Everything the store holds as one file (DAT-002; P7.6.2): what is in it, what is not, and that it
// is personal data of others, before the job starts.
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { MeStore } from '../api.ts';
import { useDescribeFailure } from '../errors.ts';

export function StoreExportDialog({
  store,
  open,
  onOpenChange,
}: {
  readonly store: MeStore;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}): JSX.Element {
  const t = useTranslations('admin.bulk.storeExport');
  const tDialog = useTranslations('ui.dialog');
  const { api, ids } = useRouteContext({ from: '/_app/stores/$storeId' });
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const start = useMutation({
    mutationFn: () =>
      api.createBulkJob({
        params: { storeId: store.id },
        body: { kind: 'store_export' },
        idempotencyKey: ids.next(),
      }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      onOpenChange(false);
      toast({ title: t('started'), description: t('startedDescription'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'bulk-jobs'] });
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-2 text-sm">
          <p>{t('description')}</p>
          <p>{t('leftOut')}</p>
          <p className="font-medium">{t('private')}</p>
        </div>
        <DialogFooter>
          <Button
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t('cancel')}
          </Button>
          <Button
            disabled={start.isPending}
            onClick={() => {
              start.mutate();
            }}
          >
            {t('start')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
